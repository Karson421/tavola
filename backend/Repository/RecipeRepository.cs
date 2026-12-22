using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Npgsql;
using Overcooked.API.Data;
using Overcooked.API.Models;
using Overcooked.API.Services;
using System.Data;

namespace Overcooked.API.Repository;

/// <summary>
/// Recipe 数据库仓储实现
/// 使用 Entity Framework Core 连接 PostgreSQL 数据库
/// </summary>
public class RecipeRepository : IRecipeRepository
{
    private const int WeekdayMaxTotalMinutes = 45;
    private const int PopularDefaultLimit = 20;
    private const int DefaultVectorCandidatePoolSize = 500;
    private const string DefaultRecipeEmbeddingModelVersion = "recipe_tower_v1";
    private static readonly TimeSpan PopularWindow = TimeSpan.FromDays(7);

    private readonly ApplicationDbContext _context;
    private readonly ILogger<RecipeRepository> _logger;
    private readonly IngredientNormalizationService _normalizationService;
    private readonly IConfiguration _configuration;

    public RecipeRepository(
        ApplicationDbContext context, 
        ILogger<RecipeRepository> logger,
        IngredientNormalizationService normalizationService,
        IConfiguration configuration)
    {
        _context = context;
        _logger = logger;
        _normalizationService = normalizationService;
        _configuration = configuration;
    }

    private bool IsVectorRecommendationsEnabled()
    {
        return _configuration.GetValue<bool?>("Embeddings:EnableVectorRecommendations") == true;
    }

    private string? ResolveUserEmbeddingModelVersion()
    {
        return _configuration["Embeddings:UserModelVersion"]
               ?? _configuration["EMBEDDINGS_USER_MODEL_VERSION"];
    }

    private string ResolveRecipeEmbeddingModelVersion()
    {
        return _configuration["Embeddings:RecipeModelVersion"]
               ?? _configuration["EMBEDDINGS_RECIPE_MODEL_VERSION"]
               ?? DefaultRecipeEmbeddingModelVersion;
    }

    private int ResolveVectorCandidatePoolSize(int desiredLimit)
    {
        var configured = _configuration.GetValue<int?>("Embeddings:CandidatePoolSize");
        if (configured.HasValue && configured.Value > 0)
        {
            return configured.Value;
        }

        // Heuristic: make sure we over-fetch enough to survive exclusions.
        return Math.Max(DefaultVectorCandidatePoolSize, desiredLimit * 25);
    }

    private async Task<List<Guid>> TryGetVectorCandidateRecipeIdsAsync(
        Guid userId,
        int candidatePoolSize,
        CancellationToken cancellationToken = default)
    {
        if (!IsVectorRecommendationsEnabled())
        {
            return new List<Guid>();
        }

        var userModelVersion = ResolveUserEmbeddingModelVersion();
        if (string.IsNullOrWhiteSpace(userModelVersion))
        {
            _logger.LogDebug("Vector recommendations disabled: Embeddings:UserModelVersion not configured");
            return new List<Guid>();
        }

        var recipeModelVersion = ResolveRecipeEmbeddingModelVersion();
        if (string.IsNullOrWhiteSpace(recipeModelVersion))
        {
            _logger.LogDebug("Vector recommendations disabled: recipe model version missing");
            return new List<Guid>();
        }

        if (candidatePoolSize <= 0)
        {
            return new List<Guid>();
        }

        var connection = _context.Database.GetDbConnection();
        var shouldClose = connection.State != ConnectionState.Open;

        try
        {
            if (shouldClose)
            {
                await _context.Database.OpenConnectionAsync(cancellationToken);
            }

            await using var command = connection.CreateCommand();
                        command.CommandText = @"
WITH u AS (
    SELECT ""Embedding"" AS user_vec
    FROM ""UserEmbeddings""
    WHERE ""UserId"" = @userId
        AND ""ModelVersion"" = @userModelVersion
    LIMIT 1
)
SELECT re.""RecipeId""
FROM ""RecipeEmbeddings"" re
JOIN u ON TRUE
WHERE re.""ModelVersion"" = @recipeModelVersion
ORDER BY re.""Embedding"" <=> u.user_vec
LIMIT @k;
";

            var pUserId = command.CreateParameter();
            pUserId.ParameterName = "userId";
            pUserId.Value = userId;
            command.Parameters.Add(pUserId);

            var pUserModel = command.CreateParameter();
            pUserModel.ParameterName = "userModelVersion";
            pUserModel.Value = userModelVersion;
            command.Parameters.Add(pUserModel);

            var pRecipeModel = command.CreateParameter();
            pRecipeModel.ParameterName = "recipeModelVersion";
            pRecipeModel.Value = recipeModelVersion;
            command.Parameters.Add(pRecipeModel);

            var pK = command.CreateParameter();
            pK.ParameterName = "k";
            pK.Value = candidatePoolSize;
            command.Parameters.Add(pK);

            // Ensure we use Npgsql's async APIs when available.
            if (command is not NpgsqlCommand npgsqlCommand)
            {
                _logger.LogWarning("Expected NpgsqlCommand for pgvector query, got {CommandType}", command.GetType().FullName);
                return new List<Guid>();
            }

            var ids = new List<Guid>(capacity: Math.Min(candidatePoolSize, 2048));
            await using var reader = await npgsqlCommand.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                if (!reader.IsDBNull(0))
                {
                    ids.Add(reader.GetGuid(0));
                }
            }

            return ids;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Vector recommendations candidate recall failed; falling back to default recommendations");
            return new List<Guid>();
        }
        finally
        {
            if (shouldClose)
            {
                await _context.Database.CloseConnectionAsync();
            }
        }
    }

    private async Task<List<Recipe>> LoadRecipesByIdsAsync(
        List<Guid> recipeIds,
        CancellationToken cancellationToken = default)
    {
        if (!recipeIds.Any())
        {
            return new List<Recipe>();
        }

        var recipes = await _context.Recipes
            .Include(r => r.RecipeIngredients).ThenInclude(ri => ri.Ingredient)
            .Include(r => r.Steps)
            .Where(r => recipeIds.Contains(r.Id) && r.UserId == null)
            .ToListAsync(cancellationToken);

        var byId = recipes.ToDictionary(r => r.Id, r => r);
        var ordered = new List<Recipe>(recipeIds.Count);
        foreach (var id in recipeIds)
        {
            if (byId.TryGetValue(id, out var recipe))
            {
                ordered.Add(recipe);
            }
        }

        return ordered;
    }

    private IQueryable<Recipe> ApplyPreferenceExclusions(
        IQueryable<Recipe> query,
        List<string> preferenceNames)
    {
        if (!preferenceNames.Any())
        {
            return query;
        }

        return query.Where(r => !(
            from ri in _context.RecipeIngredients
            join ing in _context.Ingredients on ri.IngredientId equals ing.Id
            from ex in _context.PreferenceExcludedNames
            where ri.RecipeId == r.Id
                  && preferenceNames.Contains(ex.PreferenceName)
                  && EF.Functions.ILike(ing.Name, "%" + ex.ExcludedIngredient + "%")
                  && !_context.DietaryWhitelists.Any(wl =>
                      wl.PreferenceName == ex.PreferenceName &&
                      EF.Functions.ILike(ing.Name, "%" + wl.Name + "%"))
            select ri
        ).Any());
    }

    private IQueryable<Recipe> ApplyAllergyExclusions(
        IQueryable<Recipe> query,
        List<string> allergyNames)
    {
        if (!allergyNames.Any())
        {
            return query;
        }

        return query.Where(r => !(
            from ri in _context.RecipeIngredients
            join ing in _context.Ingredients on ri.IngredientId equals ing.Id
            from ex in _context.AllergyExcludedNames
            where ri.RecipeId == r.Id
                  && allergyNames.Contains(ex.AllergyName)
                  && EF.Functions.ILike(ing.Name, "%" + ex.ExcludedIngredient + "%")
            select ri
        ).Any());
    }

    private static List<Guid> NormalizeExcludeIds(IEnumerable<Guid>? excludeIds)
    {
        return excludeIds?
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList()
            ?? new List<Guid>();
    }

    public async Task<Recipe?> GetByIdAsync(string id)
    {
        if (!Guid.TryParse(id, out var guid)) return null;

        return await _context.Recipes
            .Include(r => r.RecipeIngredients).ThenInclude(ri => ri.Ingredient)
            .Include(r => r.Steps)
            .FirstOrDefaultAsync(r => r.Id == guid);
    }

    public async Task<IEnumerable<Recipe>> GetAllAsync()
    {
        return await _context.Recipes
            .Include(r => r.RecipeIngredients).ThenInclude(ri => ri.Ingredient)
            .Include(r => r.Steps)
            .ToListAsync();
    }

    public async Task AddAsync(Recipe entity)
    {
        try
        {
            _logger.LogInformation("开始保存食谱到数据库: {RecipeId} - {RecipeTitle}", entity.Id, entity.Title);
            await _context.Recipes.AddAsync(entity);
            await _context.SaveChangesAsync();
            _logger.LogInformation("✅ 食谱保存成功: {RecipeId} - {RecipeTitle}", entity.Id, entity.Title);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "❌ 保存食谱失败: {RecipeId} - {RecipeTitle}", entity.Id, entity.Title);
            throw;
        }
    }

    public async Task UpdateAsync(Recipe entity)
    {
        try
        {
            entity.UpdatedAt = DateTime.UtcNow;
            _context.Recipes.Update(entity);
            await _context.SaveChangesAsync();
            _logger.LogInformation("✅ 食谱更新成功: {RecipeId}", entity.Id);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "❌ 更新食谱失败: {RecipeId}", entity.Id);
            throw;
        }
    }

    public async Task DeleteAsync(Recipe entity)
    {
        _context.Recipes.Remove(entity);
        await _context.SaveChangesAsync();
        _logger.LogInformation("✅ 食谱删除成功: {RecipeId}", entity.Id);
    }

    public async Task<bool> ExistsAsync(string id)
    {
        if (!Guid.TryParse(id, out var guid)) return false;
        return await _context.Recipes.AnyAsync(r => r.Id == guid);
    }

    /// <summary>
    /// 取得推薦食譜（依偏好排除、排除已推薦，並按時間排序取前 N 筆）
    /// </summary>
    public async Task<IEnumerable<Recipe>> GetRecommendationsAsync(
        Guid userId,
        int limit,
        IEnumerable<Guid>? excludeIds = null)
    {
        var desiredLimit = limit > 0 ? limit : 20;
        var excludeList = NormalizeExcludeIds(excludeIds);
        var preferenceNames = await _context.UserDietaryPreferences
            .Where(udp => udp.UserId == userId)
            .Select(udp => udp.DietaryPreference.Name)
            .Distinct()
            .ToListAsync();
        var allergyNames = await _context.UserAllergies
            .Where(ua => ua.UserId == userId)
            .Select(ua => ua.Allergy.Name)
            .Distinct()
            .ToListAsync();

        // Vector candidate recall (pgvector) to seed the recommendation pool.
        // If anything is missing/misconfigured, we fall back to the existing SQL logic.
        var candidatePoolSize = ResolveVectorCandidatePoolSize(desiredLimit);
        var vectorCandidateIds = await TryGetVectorCandidateRecipeIdsAsync(userId, candidatePoolSize);
        Dictionary<Guid, int>? vectorRank = null;
        if (vectorCandidateIds.Any())
        {
            vectorRank = vectorCandidateIds
                .Select((id, index) => new { id, index })
                .ToDictionary(x => x.id, x => x.index);
        }

        // Only shared catalogue recipes (no owner) can be recommended.
        IQueryable<Recipe> query = _context.Recipes.Where(r => r.UserId == null);
        query = query
            .Include(r => r.RecipeIngredients).ThenInclude(ri => ri.Ingredient)
            .Include(r => r.Steps);

        // 先找「未推薦過」的食譜
        var unseenQuery = query.Where(r =>
            !_context.RecipeRecommendationsSent.Any(rr => rr.UserId == userId && rr.RecipeId == r.Id));

        var dayOfWeek = DateTime.Now.DayOfWeek;
        var isWeekend = dayOfWeek == DayOfWeek.Saturday || dayOfWeek == DayOfWeek.Sunday;
        if (!isWeekend)
        {
            unseenQuery = unseenQuery.Where(r => r.TotalTime.HasValue && r.TotalTime.Value <= WeekdayMaxTotalMinutes);
        }

        if (excludeList.Any())
        {
            unseenQuery = unseenQuery.Where(r => !excludeList.Contains(r.Id));
        }

        // If we have vector candidates, restrict unseen selection to that pool.
        if (vectorCandidateIds.Any())
        {
            unseenQuery = unseenQuery.Where(r => vectorCandidateIds.Contains(r.Id));
        }

        if (preferenceNames.Any())
        {
            // 排除禁食材（考慮白名單）
            unseenQuery = ApplyPreferenceExclusions(unseenQuery, preferenceNames);
        }
        if (allergyNames.Any())
        {
            unseenQuery = ApplyAllergyExclusions(unseenQuery, allergyNames);
        }

        List<Recipe> unseen;
        if (vectorRank is not null)
        {
            // First fetch IDs only (lighter), order in-memory by vector rank, then load full recipes.
            var unseenIds = await unseenQuery
                .Select(r => r.Id)
                .ToListAsync();

            var orderedIds = unseenIds
                .Where(id => vectorRank.ContainsKey(id))
                .OrderBy(id => vectorRank[id])
                .Take(desiredLimit)
                .ToList();

            unseen = await LoadRecipesByIdsAsync(orderedIds);
        }
        else
        {
            unseen = await unseenQuery
                .OrderByDescending(r => r.UpdatedAt)
                .ThenByDescending(r => r.CreatedAt)
                .Take(desiredLimit)
                .ToListAsync();
        }

        if (unseen.Count >= desiredLimit)
        {
            return unseen;
        }

        // 若已經全部看過（或被偏好/排除條件卡住），用「最久以前推薦過」的補足。
        var remaining = desiredLimit - unseen.Count;
        var alreadySelectedIds = unseen.Select(r => r.Id).ToList();

        IQueryable<Recipe> fallbackQuery = _context.Recipes
            .Include(r => r.RecipeIngredients).ThenInclude(ri => ri.Ingredient)
            .Include(r => r.Steps)
            .Where(r => r.UserId == null &&
                _context.RecipeRecommendationsSent.Any(rr => rr.UserId == userId && rr.RecipeId == r.Id));

        if (!isWeekend)
        {
            fallbackQuery = fallbackQuery.Where(r => r.TotalTime.HasValue && r.TotalTime.Value <= WeekdayMaxTotalMinutes);
        }

        if (excludeList.Any())
        {
            fallbackQuery = fallbackQuery.Where(r => !excludeList.Contains(r.Id));
        }

        if (alreadySelectedIds.Any())
        {
            fallbackQuery = fallbackQuery.Where(r => !alreadySelectedIds.Contains(r.Id));
        }

        if (preferenceNames.Any())
        {
            fallbackQuery = ApplyPreferenceExclusions(fallbackQuery, preferenceNames);
        }
        if (allergyNames.Any())
        {
            fallbackQuery = ApplyAllergyExclusions(fallbackQuery, allergyNames);
        }

        var fallback = await fallbackQuery
            .OrderBy(r => _context.RecipeRecommendationsSent
                .Where(rr => rr.UserId == userId && rr.RecipeId == r.Id)
                .Select(rr => rr.SentAt)
                .FirstOrDefault())
            .ThenByDescending(r => r.UpdatedAt)
            .ThenByDescending(r => r.CreatedAt)
            .Take(remaining)
            .ToListAsync();

        unseen.AddRange(fallback);
        return unseen;
    }

    public async Task<IEnumerable<Recipe>> GetQuickRecipesAsync(
        Guid userId,
        int limit,
        IEnumerable<Guid>? excludeIds = null)
    {
        var desiredLimit = limit > 0 ? limit : 20;
        var excludeList = NormalizeExcludeIds(excludeIds);
        var preferenceNames = await _context.UserDietaryPreferences
            .Where(udp => udp.UserId == userId)
            .Select(udp => udp.DietaryPreference.Name)
            .Distinct()
            .ToListAsync();
        var allergyNames = await _context.UserAllergies
            .Where(ua => ua.UserId == userId)
            .Select(ua => ua.Allergy.Name)
            .Distinct()
            .ToListAsync();

        // Vector candidate recall (pgvector) to seed the quick-recipe pool.
        // If anything is missing/misconfigured, we fall back to the existing SQL logic.
        var candidatePoolSize = ResolveVectorCandidatePoolSize(desiredLimit);
        var vectorCandidateIds = await TryGetVectorCandidateRecipeIdsAsync(userId, candidatePoolSize);
        Dictionary<Guid, int>? vectorRank = null;
        if (vectorCandidateIds.Any())
        {
            vectorRank = vectorCandidateIds
                .Select((id, index) => new { id, index })
                .ToDictionary(x => x.id, x => x.index);
        }

        // Only shared catalogue recipes (no owner) can be recommended.
        IQueryable<Recipe> query = _context.Recipes.Where(r => r.UserId == null);
        query = query
            .Include(r => r.RecipeIngredients).ThenInclude(ri => ri.Ingredient)
            .Include(r => r.Steps);

        query = query.Where(r => r.TotalTime.HasValue && r.TotalTime.Value < 30);

        // 先找「未推薦過」的快速食譜
        var unseenQuery = query.Where(r =>
            !_context.QuickRecipeRecommendationsSent.Any(qr => qr.UserId == userId && qr.RecipeId == r.Id));

        if (excludeList.Any())
        {
            unseenQuery = unseenQuery.Where(r => !excludeList.Contains(r.Id));
        }

        // If we have vector candidates, restrict unseen selection to that pool.
        if (vectorCandidateIds.Any())
        {
            unseenQuery = unseenQuery.Where(r => vectorCandidateIds.Contains(r.Id));
        }

        if (preferenceNames.Any())
        {
            // 排除禁食材（考慮白名單）
            unseenQuery = ApplyPreferenceExclusions(unseenQuery, preferenceNames);
        }
        if (allergyNames.Any())
        {
            unseenQuery = ApplyAllergyExclusions(unseenQuery, allergyNames);
        }

        List<Recipe> unseen;
        if (vectorRank is not null)
        {
            var unseenIds = await unseenQuery
                .Select(r => r.Id)
                .ToListAsync();

            var orderedIds = unseenIds
                .Where(id => vectorRank.ContainsKey(id))
                .OrderBy(id => vectorRank[id])
                .Take(desiredLimit)
                .ToList();

            unseen = await LoadRecipesByIdsAsync(orderedIds);
        }
        else
        {
            unseen = await unseenQuery
                .OrderByDescending(r => r.UpdatedAt)
                .ThenByDescending(r => r.CreatedAt)
                .Take(desiredLimit)
                .ToListAsync();
        }

        if (unseen.Count >= desiredLimit)
        {
            return unseen;
        }

        var remaining = desiredLimit - unseen.Count;
        var alreadySelectedIds = unseen.Select(r => r.Id).ToList();

        IQueryable<Recipe> fallbackQuery = _context.Recipes
            .Include(r => r.RecipeIngredients).ThenInclude(ri => ri.Ingredient)
            .Include(r => r.Steps)
            .Where(r => r.UserId == null)
            .Where(r => r.TotalTime.HasValue && r.TotalTime.Value < 30)
            .Where(r => _context.QuickRecipeRecommendationsSent.Any(qr => qr.UserId == userId && qr.RecipeId == r.Id));

        if (excludeList.Any())
        {
            fallbackQuery = fallbackQuery.Where(r => !excludeList.Contains(r.Id));
        }

        if (alreadySelectedIds.Any())
        {
            fallbackQuery = fallbackQuery.Where(r => !alreadySelectedIds.Contains(r.Id));
        }

        // If we have vector candidates, restrict fallback selection to that pool.
        if (vectorCandidateIds.Any())
        {
            fallbackQuery = fallbackQuery.Where(r => vectorCandidateIds.Contains(r.Id));
        }

        if (preferenceNames.Any())
        {
            fallbackQuery = ApplyPreferenceExclusions(fallbackQuery, preferenceNames);
        }
        if (allergyNames.Any())
        {
            fallbackQuery = ApplyAllergyExclusions(fallbackQuery, allergyNames);
        }

        List<Recipe> fallback;
        if (vectorRank is not null)
        {
            var fallbackIds = await fallbackQuery
                .Select(r => r.Id)
                .ToListAsync();

            var orderedFallbackIds = fallbackIds
                .Where(id => vectorRank.ContainsKey(id))
                .OrderBy(id => vectorRank[id])
                .Take(remaining)
                .ToList();

            fallback = await LoadRecipesByIdsAsync(orderedFallbackIds);
        }
        else
        {
            fallback = await fallbackQuery
                .OrderBy(r => _context.QuickRecipeRecommendationsSent
                    .Where(qr => qr.UserId == userId && qr.RecipeId == r.Id)
                    .Select(qr => qr.SentAt)
                    .FirstOrDefault())
                .ThenByDescending(r => r.UpdatedAt)
                .ThenByDescending(r => r.CreatedAt)
                .Take(remaining)
                .ToListAsync();
        }

        unseen.AddRange(fallback);
        return unseen;
    }

    /// <summary>
    /// 取得本週熱門食譜（過去 7 天最多人做過）
    /// </summary>
    public async Task<IEnumerable<Recipe>> GetPopularThisWeekAsync(
        Guid userId,
        int limit,
        IEnumerable<Guid>? excludeIds = null)
    {
        var excludeList = NormalizeExcludeIds(excludeIds);
        var preferenceNames = await _context.UserDietaryPreferences
            .Where(udp => udp.UserId == userId)
            .Select(udp => udp.DietaryPreference.Name)
            .Distinct()
            .ToListAsync();
        var allergyNames = await _context.UserAllergies
            .Where(ua => ua.UserId == userId)
            .Select(ua => ua.Allergy.Name)
            .Distinct()
            .ToListAsync();

        var take = limit > 0 ? limit : PopularDefaultLimit;
        var since = DateTime.UtcNow.Subtract(PopularWindow);

        var logsQuery = _context.CookingLogs.Where(cl => cl.CookedAt >= since && cl.Notes != CookingLog.DemoNote);
        var hasLogs = await logsQuery.AnyAsync();

        if (!hasLogs)
        {
            IQueryable<Recipe> fallbackQuery = _context.Recipes
                .Where(r => r.UserId == null)
                .Include(r => r.RecipeIngredients).ThenInclude(ri => ri.Ingredient)
                .Include(r => r.Steps);

            if (excludeList.Any())
            {
                fallbackQuery = fallbackQuery.Where(r => !excludeList.Contains(r.Id));
            }

            fallbackQuery = ApplyPreferenceExclusions(fallbackQuery, preferenceNames);
            fallbackQuery = ApplyAllergyExclusions(fallbackQuery, allergyNames);

            return await fallbackQuery
                .OrderByDescending(r => r.UpdatedAt)
                .ThenByDescending(r => r.CreatedAt)
                .Take(take)
                .ToListAsync();
        }

        var filteredRecipes = ApplyPreferenceExclusions(_context.Recipes.Where(r => r.UserId == null), preferenceNames);
        filteredRecipes = ApplyAllergyExclusions(filteredRecipes, allergyNames);
        if (excludeList.Any())
        {
            filteredRecipes = filteredRecipes.Where(r => !excludeList.Contains(r.Id));
        }

        var popularIds = await logsQuery
            .Join(filteredRecipes, cl => cl.RecipeId, r => r.Id, (cl, r) => new { cl.RecipeId, cl.UserId })
            .GroupBy(x => x.RecipeId)
            .Select(g => new
            {
                RecipeId = g.Key,
                UniqueUsers = g.Select(x => x.UserId).Distinct().Count()
            })
            .OrderByDescending(x => x.UniqueUsers)
            .ThenByDescending(x => x.RecipeId)
            .Take(take)
            .ToListAsync();

        if (!popularIds.Any())
        {
            IQueryable<Recipe> fallbackQuery = _context.Recipes
                .Where(r => r.UserId == null)
                .Include(r => r.RecipeIngredients).ThenInclude(ri => ri.Ingredient)
                .Include(r => r.Steps);

            if (excludeList.Any())
            {
                fallbackQuery = fallbackQuery.Where(r => !excludeList.Contains(r.Id));
            }

            fallbackQuery = ApplyPreferenceExclusions(fallbackQuery, preferenceNames);
            fallbackQuery = ApplyAllergyExclusions(fallbackQuery, allergyNames);

            return await fallbackQuery
                .OrderByDescending(r => r.UpdatedAt)
                .ThenByDescending(r => r.CreatedAt)
                .Take(take)
                .ToListAsync();
        }

        var popularIdList = popularIds.Select(x => x.RecipeId).ToList();
        var popularRank = popularIds.ToDictionary(x => x.RecipeId, x => x.UniqueUsers);

        var recipes = await _context.Recipes
            .Include(r => r.RecipeIngredients).ThenInclude(ri => ri.Ingredient)
            .Include(r => r.Steps)
            .Where(r => popularIdList.Contains(r.Id) && r.UserId == null)
            .ToListAsync();

        return recipes
            .OrderByDescending(r => popularRank[r.Id])
            .ThenByDescending(r => r.UpdatedAt)
            .ThenByDescending(r => r.CreatedAt)
            .ToList();
    }

    /// <summary>
    /// 取得食谱数据版本（用于前端缓存失效判断）
    /// </summary>
    public async Task<string> GetRecipesDataVersionAsync()
    {
        var count = await _context.Recipes.CountAsync();
        if (count == 0)
        {
            return "0:0:0:0";
        }

        var maxUpdatedAt = await _context.Recipes.MaxAsync(r => (DateTime?)r.UpdatedAt);
        var minId = await _context.Recipes
            .OrderBy(r => r.Id)
            .Select(r => r.Id)
            .FirstOrDefaultAsync();
        var maxId = await _context.Recipes
            .OrderByDescending(r => r.Id)
            .Select(r => r.Id)
            .FirstOrDefaultAsync();
        var ticks = maxUpdatedAt?.ToUniversalTime().Ticks ?? 0;

        return $"{count}:{ticks}:{minId}:{maxId}";
    }

    /// <summary>
    /// 取得最近瀏覽的食譜
    /// </summary>
    public async Task<IEnumerable<Recipe>> GetRecentlyViewedAsync(Guid userId, int limit)
    {
        var views = await _context.RecipeViews
            .Where(rv => rv.UserId == userId)
            .OrderByDescending(rv => rv.ViewedAt)
            .Include(rv => rv.Recipe).ThenInclude(r => r.RecipeIngredients).ThenInclude(ri => ri.Ingredient)
            .Include(rv => rv.Recipe).ThenInclude(r => r.Steps)
            .ToListAsync();

        return views.Select(rv => rv.Recipe).ToList();
    }

    /// <summary>
    /// 取得最近下廚的食譜
    /// </summary>
    public async Task<IEnumerable<Recipe>> GetRecentlyCookedAsync(Guid userId, int limit)
    {
        var logs = await _context.CookingLogs
            .Where(cl => cl.UserId == userId)
            .OrderByDescending(cl => cl.CookedAt)
            .Include(cl => cl.Recipe).ThenInclude(r => r.RecipeIngredients).ThenInclude(ri => ri.Ingredient)
            .Include(cl => cl.Recipe).ThenInclude(r => r.Steps)
            .ToListAsync();

        return logs.Select(cl => cl.Recipe).ToList();
    }

    public async Task AddOrUpdateRecipeViewAsync(Guid userId, Guid recipeId)
    {
        var existing = await _context.RecipeViews
            .FirstOrDefaultAsync(rv => rv.UserId == userId && rv.RecipeId == recipeId);

        if (existing == null)
        {
            await _context.RecipeViews.AddAsync(new RecipeView
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                RecipeId = recipeId,
                ViewedAt = DateTime.UtcNow,
                ViewCount = 1
            });
        }
        else
        {
            existing.ViewedAt = DateTime.UtcNow;
            existing.ViewCount += 1;
            _context.RecipeViews.Update(existing);
        }

        await _context.SaveChangesAsync();
    }

    public async Task AddOrUpdateCookingLogAsync(Guid userId, Guid recipeId)
    {
        var existing = await _context.CookingLogs
            .FirstOrDefaultAsync(cl => cl.UserId == userId && cl.RecipeId == recipeId);

        var now = DateTime.UtcNow;
        if (existing == null)
        {
            await _context.CookingLogs.AddAsync(new CookingLog
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                RecipeId = recipeId,
                CookedAt = now,
                CookCount = 1
            });
        }
        else
        {
            if (existing.Notes == CookingLog.DemoNote)
            {
                existing.Notes = null;
                existing.CookCount = 1;
                existing.CookedAt = now;
            }
            var lastCookedDate = existing.CookedAt.ToUniversalTime().Date;
            var todayDate = now.Date;
            existing.CookedAt = now;
            if (lastCookedDate != todayDate)
            {
                existing.CookCount += 1;
            }
            _context.CookingLogs.Update(existing);
        }

        await _context.SaveChangesAsync();
    }

    public async Task AddRecommendationsSentAsync(Guid userId, IEnumerable<Guid> recipeIds)
    {
        var now = DateTime.UtcNow;
        var uniqueIds = recipeIds
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList();

        if (!uniqueIds.Any())
        {
            return;
        }

        var existing = await _context.RecipeRecommendationsSent
            .Where(rr => rr.UserId == userId && uniqueIds.Contains(rr.RecipeId))
            .ToListAsync();

        var existingSet = existing.Select(rr => rr.RecipeId).ToHashSet();

        // Update SentAt for repeats so we can rotate by least-recently-sent.
        foreach (var row in existing)
        {
            row.SentAt = now;
        }

        var newRecords = uniqueIds
            .Where(id => !existingSet.Contains(id))
            .Select(id => new RecipeRecommendationSent
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                RecipeId = id,
                SentAt = now
            })
            .ToList();

        if (newRecords.Any())
        {
            await _context.RecipeRecommendationsSent.AddRangeAsync(newRecords);
        }

        if (existing.Any() || newRecords.Any())
        {
            try
            {
                await _context.SaveChangesAsync();
            }
            catch (DbUpdateException ex)
            {
                // Best-effort tracking: don't break the main recommendation flow.
                _logger.LogWarning(ex, "Failed to persist RecipeRecommendationsSent tracking for user {UserId}", userId);
                _context.ChangeTracker.Clear();
            }
        }
    }

    public async Task AddQuickRecommendationsSentAsync(Guid userId, IEnumerable<Guid> recipeIds)
    {
        var now = DateTime.UtcNow;
        var uniqueIds = recipeIds
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList();

        if (!uniqueIds.Any())
        {
            return;
        }

        var existing = await _context.QuickRecipeRecommendationsSent
            .Where(qr => qr.UserId == userId && uniqueIds.Contains(qr.RecipeId))
            .ToListAsync();

        var existingSet = existing.Select(qr => qr.RecipeId).ToHashSet();

        foreach (var row in existing)
        {
            row.SentAt = now;
        }

        var newRecords = uniqueIds
            .Where(id => !existingSet.Contains(id))
            .Select(id => new QuickRecipeRecommendationSent
            {
                Id = Guid.NewGuid(),
                UserId = userId,
                RecipeId = id,
                SentAt = now
            })
            .ToList();

        if (newRecords.Any())
        {
            await _context.QuickRecipeRecommendationsSent.AddRangeAsync(newRecords);
        }

        if (existing.Any() || newRecords.Any())
        {
            try
            {
                await _context.SaveChangesAsync();
            }
            catch (DbUpdateException ex)
            {
                // Best-effort tracking: don't break the main quick recipes flow.
                _logger.LogWarning(ex, "Failed to persist QuickRecipeRecommendationsSent tracking for user {UserId}", userId);
                _context.ChangeTracker.Clear();
            }
        }
    }

    /// <summary>
    /// 查找或创建食材
    /// 如果食材已存在（按名称），则返回现有食材；否则创建新食材
    /// </summary>
    public async Task<Ingredient> FindOrCreateIngredientAsync(string name)
    {
        var normalizedKey = _normalizationService.NormalizeKey(name);

        // 优先使用数据库函数进行查找（性能更好）
        // 如果数据库函数不存在，则回退到内存查找
        Ingredient? existing = null;
        
        try
        {
            // 尝试使用 PostgreSQL 的 normalize_ingredient_key 函数
            existing = await _context.Ingredients
                .FromSqlRaw(
                    @"SELECT * FROM ""Ingredients"" 
                      WHERE normalize_ingredient_key(""Name"") = normalize_ingredient_key({0})
                      ORDER BY ""CreatedAt"" DESC",
                    name)
                .FirstOrDefaultAsync();
        }
        catch
        {
            // 如果数据库函数不存在，回退到内存查找
            // 这对于中小型数据库是可以接受的
            var allIngredients = await _context.Ingredients.ToListAsync();
            existing = allIngredients.FirstOrDefault(i => 
                _normalizationService.NormalizeKey(i.Name) == normalizedKey);
        }

        if (existing != null)
        {
            _logger.LogDebug("找到现有食材: {OriginalName} -> {ExistingName} (ID: {IngredientId})", 
                name, existing.Name, existing.Id);
            return existing;
        }

        // 创建新食材，使用标准化名称
        var standardizedName = _normalizationService.StandardizeName(name);
        var newIngredient = new Ingredient
        {
            Id = Guid.NewGuid(),
            Name = standardizedName,
            Category = null,
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };

        await _context.Ingredients.AddAsync(newIngredient);
        await _context.SaveChangesAsync();

        _logger.LogInformation("✅ 创建新食材: {OriginalName} -> {StandardizedName} (ID: {IngredientId})", 
            name, standardizedName, newIngredient.Id);

        return newIngredient;
    }
}
