using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Overcooked.API.Data;
using Overcooked.API.Dtos.Requests;
using Overcooked.API.Dtos.Responses;
using Overcooked.API.Services;
using Overcooked.API.Repository;
using Overcooked.API.Models;

namespace Overcooked.API.Controllers;

/// <summary>
/// Recipe控制器
/// 负责处理Recipe相关的HTTP请求
/// 只负责HTTP层面的处理，业务逻辑在Service层
/// </summary>
[ApiController]
[Route("api/[controller]")]
public class RecipesController : BaseController
{
    private readonly RecipeService _recipeService;
    private readonly IRecipeRepository _recipeRepository;
    private readonly ApplicationDbContext _db;
    private readonly ILogger<RecipesController> _logger;

    public RecipesController(
        RecipeService recipeService,
        IRecipeRepository recipeRepository,
        ApplicationDbContext db,
        ILogger<RecipesController> logger)
    {
        _recipeService = recipeService;
        _recipeRepository = recipeRepository;
        _db = db;
        _logger = logger;
    }

    /// <summary>
    /// 获取所有Recipe
    /// </summary>
    /// <returns>Recipe列表</returns>
    /// <response code="200">成功返回Recipe列表</response>
    [HttpGet]
    [ProducesResponseType(typeof(ApiResponse<IEnumerable<RecipeResponseDto>>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetAll()
    {
        var result = await _recipeService.GetAllAsync();
        return Ok200(result, "获取Recipe列表成功");
    }

    /// <summary>
    /// 获取推荐食谱列表（默认 20 条）
    /// </summary>
    [HttpGet("recommendations")]
    [ProducesResponseType(typeof(ApiResponse<IEnumerable<RecipeResponseDto>>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetRecommendations(
        [FromQuery] int limit = 20,
        [FromQuery] List<string>? excludeIds = null, [FromQuery] string? locale = null)
    {
        // 后端自行判定用户：有 token 就用认证用户，无 token 用默认用户
        var effectiveUserId = Guid.Parse(GetCurrentUserId());

        var take = limit > 0 ? limit : 20;
        var excludeList = ParseExcludeIds(excludeIds);
        var recipes = (await _recipeRepository.GetRecommendationsAsync(
            effectiveUserId,
            take,
            excludeList)).ToList();

        // 记录已推荐（用于后续请求去重，不再限制“每天同一组”）
        // NOTE: 這是輔助追蹤資料；寫入失敗不應影響主要 API 回傳。
        try
        {
            await _recipeRepository.AddRecommendationsSentAsync(
                effectiveUserId,
                recipes.Select(r => r.Id));
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Failed to persist recommendation-sent tracking for user {UserId}", effectiveUserId);
        }

        var favoriteIds = await GetFavoriteRecipeIdsAsync(effectiveUserId, recipes.Select(r => r.Id));
        var (recipeTranslations, stepTranslations, ingredientTranslations) = await GetTranslationsAsync(recipes, locale);
        var data = MapRecipesWithTranslations(recipes, favoriteIds, recipeTranslations, stepTranslations, ingredientTranslations);

        return Ok200(data, "获取推荐食谱成功");
    }

    /// <summary>
    /// 获取 30 分钟内食谱列表（默认 20 条）
    /// </summary>
    [HttpGet("quick")]
    [ProducesResponseType(typeof(ApiResponse<IEnumerable<RecipeResponseDto>>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetQuickRecipes(
        [FromQuery] int limit = 20,
        [FromQuery] List<string>? excludeIds = null, [FromQuery] string? locale = null)
    {
        // 后端自行判定用户：有 token 就用认证用户，无 token 用默认用户
        var effectiveUserId = Guid.Parse(GetCurrentUserId());

        var take = limit > 0 ? limit : 20;
        var excludeList = ParseExcludeIds(excludeIds);
        var recipes = (await _recipeRepository.GetQuickRecipesAsync(
            effectiveUserId,
            take,
            excludeList)).ToList();

        // 记录已推荐（用于后续请求去重，不再限制“每天同一组”）
        // NOTE: 這是輔助追蹤資料；寫入失敗不應影響主要 API 回傳。
        try
        {
            await _recipeRepository.AddQuickRecommendationsSentAsync(
                effectiveUserId,
                recipes.Select(r => r.Id));
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Failed to persist quick-recommendation-sent tracking for user {UserId}", effectiveUserId);
        }

        var favoriteIds = await GetFavoriteRecipeIdsAsync(effectiveUserId, recipes.Select(r => r.Id));
        var (recipeTranslations, stepTranslations, ingredientTranslations) = await GetTranslationsAsync(recipes, locale);
        var data = MapRecipesWithTranslations(recipes, favoriteIds, recipeTranslations, stepTranslations, ingredientTranslations);
        return Ok200(data, "获取快速食谱成功");
    }

    /// <summary>
    /// 获取本周热门食谱列表（默认 20 条）
    /// </summary>
    [HttpGet("popular")]
    [ProducesResponseType(typeof(ApiResponse<IEnumerable<RecipeResponseDto>>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetPopularThisWeek(
        [FromQuery] int limit = 20,
        [FromQuery] List<string>? excludeIds = null, [FromQuery] string? locale = null)
    {
        var effectiveUserId = Guid.Parse(GetCurrentUserId());
        var excludeList = ParseExcludeIds(excludeIds);
        var recipes = (await _recipeRepository.GetPopularThisWeekAsync(
            effectiveUserId,
            limit > 0 ? limit : 20,
            excludeList)).ToList();

        var favoriteIds = await GetFavoriteRecipeIdsAsync(effectiveUserId, recipes.Select(r => r.Id));
        var (recipeTranslations, stepTranslations, ingredientTranslations) = await GetTranslationsAsync(recipes, locale);
        var data = MapRecipesWithTranslations(recipes, favoriteIds, recipeTranslations, stepTranslations, ingredientTranslations);
        return Ok200(data, "获取本周热门食谱成功");
    }

    /// <summary>
    /// 获取食谱数据版本（用于前端缓存失效）
    /// </summary>
    [HttpGet("data-version")]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetDataVersion()
    {
        var version = await _recipeRepository.GetRecipesDataVersionAsync();
        return Ok200(new { dataVersion = version }, "获取数据版本成功");
    }

    /// <summary>
    /// 获取最近浏览的食谱列表（默认 20 条）
    /// </summary>
    [HttpGet("recently-viewed")]
    [ProducesResponseType(typeof(ApiResponse<IEnumerable<RecipeResponseDto>>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetRecentlyViewed([FromQuery] int limit = 20, [FromQuery] string? locale = null)
    {
        var effectiveUserId = Guid.Parse(GetCurrentUserId());
        var recipes = (await _recipeRepository.GetRecentlyViewedAsync(effectiveUserId, limit > 0 ? limit : 20)).ToList();

        var favoriteIds = await GetFavoriteRecipeIdsAsync(effectiveUserId, recipes.Select(r => r.Id));
        var (recipeTranslations, stepTranslations, ingredientTranslations) = await GetTranslationsAsync(recipes, locale);
        var data = MapRecipesWithTranslations(recipes, favoriteIds, recipeTranslations, stepTranslations, ingredientTranslations);
        return Ok200(data, "获取最近浏览食谱成功");
    }

    /// <summary>
    /// 获取最近下厨的食谱列表（默认 20 条）
    /// </summary>
    [HttpGet("recently-cooked")]
    [ProducesResponseType(typeof(ApiResponse<IEnumerable<RecipeResponseDto>>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetRecentlyCooked([FromQuery] int limit = 20, [FromQuery] string? locale = null)
    {
        var effectiveUserId = Guid.Parse(GetCurrentUserId());
        var recipes = (await _recipeRepository.GetRecentlyCookedAsync(effectiveUserId, limit > 0 ? limit : 20)).ToList();

        var favoriteIds = await GetFavoriteRecipeIdsAsync(effectiveUserId, recipes.Select(r => r.Id));
        var (recipeTranslations, stepTranslations, ingredientTranslations) = await GetTranslationsAsync(recipes, locale);
        var data = MapRecipesWithTranslations(recipes, favoriteIds, recipeTranslations, stepTranslations, ingredientTranslations);
        return Ok200(data, "获取最近下厨食谱成功");
    }

    /// <summary>
    /// 记录食谱浏览
    /// </summary>
    [HttpPost("{id}/view")]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status200OK)]
    public async Task<IActionResult> RecordView(string id)
    {
        if (!Guid.TryParse(id, out var recipeId))
        {
            return BadRequest400("Recipe ID 无效");
        }

        var exists = await _recipeRepository.ExistsAsync(id);
        if (!exists)
        {
            return NotFound404($"Recipe (ID: {id}) 不存在");
        }

        var effectiveUserId = Guid.Parse(GetCurrentUserId());
        await _recipeRepository.AddOrUpdateRecipeViewAsync(effectiveUserId, recipeId);

        return Ok200(new { recipeId = id }, "记录浏览成功");
    }

    /// <summary>
    /// 记录下厨开始
    /// </summary>
    [HttpPost("{id}/cook")]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status200OK)]
    public async Task<IActionResult> RecordCook(string id)
    {
        if (!Guid.TryParse(id, out var recipeId))
        {
            return BadRequest400("Recipe ID 无效");
        }

        var exists = await _recipeRepository.ExistsAsync(id);
        if (!exists)
        {
            return NotFound404($"Recipe (ID: {id}) 不存在");
        }

        var effectiveUserId = Guid.Parse(GetCurrentUserId());
        await _recipeRepository.AddOrUpdateCookingLogAsync(effectiveUserId, recipeId);

        return Ok200(new { recipeId = id }, "记录下厨成功");
    }

    /// <summary>
    /// 根据ID获取Recipe
    /// </summary>
    /// <param name="id">Recipe ID</param>
    /// <returns>Recipe详情</returns>
    /// <response code="200">成功返回Recipe详情</response>
    /// <response code="404">Recipe不存在</response>
    [HttpGet("{id}")]
    [ProducesResponseType(typeof(ApiResponse<RecipeResponseDto>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetById(string id, [FromQuery] string? locale = null)
    {
        if (!Guid.TryParse(id, out var recipeId))
        {
            return BadRequest400("Recipe ID 无效");
        }

        var effectiveUserId = Guid.Parse(GetCurrentUserId());
        var isAdmin = await _db.Users.AnyAsync(u => u.Id == effectiveUserId && u.IsAdmin);
        var recipes = await LoadRecipesByIdsAsync(new[] { recipeId }, effectiveUserId, isAdmin);
        var recipe = recipes.FirstOrDefault();
        if (recipe == null)
        {
            return NotFound404($"Recipe (ID: {id}) 不存在");
        }

        var favoriteIds = await GetFavoriteRecipeIdsAsync(effectiveUserId, new[] { recipeId });
        var (recipeTranslations, stepTranslations, ingredientTranslations) = await GetTranslationsAsync(recipes, locale);
        var data = MapRecipe(
            recipe,
            favoriteIds.Contains(recipeId),
            recipeTranslations.TryGetValue(recipeId, out var rt) ? rt : null,
            stepTranslations,
            ingredientTranslations);

        return Ok200(data, "获取Recipe成功");
    }

    /// <summary>
    /// 创建Recipe
    /// </summary>
    /// <param name="request">Recipe创建请求</param>
    /// <returns>创建的Recipe</returns>
    /// <response code="201">成功创建Recipe</response>
    /// <response code="400">请求参数无效</response>
    [HttpPost]
    [ProducesResponseType(typeof(ApiResponse<RecipeResponseDto>), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> Create([FromBody] CreateRecipeRequest request)
    {
        try
        {
            // 获取当前登录用户的ID
            var userId = GetCurrentUserId();
            var result = await _recipeService.CreateAsync(request, userId);
            return Created201(result, "Recipe created successfully");
        }
        catch (ArgumentException ex)
        {
            return BadRequest400("Failed to create Recipe", new List<string> { ex.Message });
        }
    }

    /// <summary>
    /// 更新Recipe
    /// </summary>
    /// <param name="id">Recipe ID</param>
    /// <param name="request">Recipe更新请求</param>
    /// <returns>更新后的Recipe</returns>
    /// <response code="200">成功更新Recipe</response>
    /// <response code="404">Recipe不存在</response>
    /// <response code="400">请求参数无效</response>
    [HttpPut("{id}")]
    [ProducesResponseType(typeof(ApiResponse<RecipeResponseDto>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> Update(string id, [FromBody] UpdateRecipeRequest request)
    {
        try
        {
            var result = await _recipeService.UpdateAsync(id, request);
            if (result == null)
                return NotFound404($"Recipe (ID: {id})  does not exist");

            return Ok200(result, "Recipe updated successfully");
        }
        catch (ArgumentException ex)
        {
            return BadRequest400("Failed to update Recipe", new List<string> { ex.Message });
        }
    }

    /// <summary>
    /// 删除Recipe（软删除）
    /// </summary>
    /// <param name="id">Recipe ID</param>
    /// <returns>无内容</returns>
    /// <response code="204">成功删除Recipe</response>
    /// <response code="404">Recipe不存在</response>
    [HttpDelete("{id}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Delete(string id)
    {
        var result = await _recipeService.DeleteAsync(id);
        if (!result)
            return NotFound404($"Recipe (ID: {id}) does not exist");
        
        return NoContent204();
    }

    /// <summary>
    /// 从URL导入食谱（直接保存到 ImportedRecipes 表）
    /// </summary>
    /// <param name="request">包含食谱URL的请求对象</param>
    /// <returns>返回导入的食谱数据</returns>
    /// <response code="201">成功导入并保存到数据库</response>
    /// <response code="400">请求参数无效或URL解析失败</response>
    [HttpPost("import-url")]
    [ProducesResponseType(typeof(ApiResponse<RecipeResponseDto>), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> ImportFromUrl([FromBody] ImportRecipeFromUrlRequest request)
    {
        try
        {
            // 获取当前登录用户的ID
            var userId = GetCurrentUserId();
            _logger.LogInformation("🔍 [ImportFromUrl] Current UserId: {UserId}, SourceUrl: {SourceUrl}", userId, request.SourceUrl);
            var result = await _recipeService.ImportFromUrlAsync(request, userId);
            _logger.LogInformation("✅ [ImportFromUrl] Recipe imported successfully: {RecipeId}", result.Id);
            return Created201(result, "Recipe imported and saved successfully");
        }
        catch (ArgumentException ex)
        {
            _logger.LogError(ex, "❌ [ImportFromUrl] Failed to parse URL: {SourceUrl}", request.SourceUrl);
            return BadRequest400("Failed to parse URL", new List<string> { ex.Message });
        }
        catch (HttpRequestException ex)
        {
            _logger.LogError(ex, "❌ [ImportFromUrl] Failed to access the URL: {SourceUrl}", request.SourceUrl);
            return BadRequest400("Failed to access the URL", new List<string> { ex.Message });
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "❌ [ImportFromUrl] Unexpected error: {SourceUrl}", request.SourceUrl);
            return BadRequest400("Failed to import recipe");
        }
    }

    /// <summary>
    /// 获取当前用户的导入食谱列表
    /// </summary>
    /// <returns>导入食谱列表</returns>
    /// <response code="200">成功返回导入食谱列表</response>
    /// <summary>
    /// 管理员查看食谱列表（带 tag 过滤，默认按创建时间排序）
    /// </summary>
    [HttpGet("admin-list")]
    [ProducesResponseType(typeof(ApiResponse<AdminRecipeListResponseDto>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetAdminList([FromQuery] int limit = 50, [FromQuery] string? tag = null, [FromQuery] string? cursor = null, [FromQuery] bool excludeViewed = false)
    {
        // 验证当前用户为 admin
        var currentUserId = GetCurrentUserId();
        if (!Guid.TryParse(currentUserId, out var currentGuid))
        {
            return Unauthorized401("未授权");
        }

        var currentUser = await _db.Users.FindAsync(currentGuid);
        if (currentUser == null)
        {
            return Unauthorized401("用户不存在");
        }

        if (!currentUser.IsAdmin)
        {
            return Forbidden403("仅管理员可访问此接口");
        }

        var q = _db.Recipes
            .Include(r => r.RecipeIngredients).ThenInclude(ri => ri.Ingredient)
            .Include(r => r.Steps)
            .AsQueryable();

        if (excludeViewed)
        {
            var viewedIds = _db.EditorViewedRecipes
                .Where(v => v.EditorId == currentGuid)
                .Select(v => v.RecipeId);
            q = q.Where(r => !viewedIds.Contains(r.Id));
        }

        // 简单的 tag -> 关键词 映射（匹配 title 或 description）
        if (!string.IsNullOrWhiteSpace(tag))
        {
            var t = tag.Trim().ToLowerInvariant();
            var keywords = t switch
            {
                "main dish" => new[] { "main", "chicken", "beef", "pork", "fish", "steak", "rice", "noodle", "curry" },
                "dessert" => new[] { "dessert", "cake", "cookie", "pie", "pudding", "dessert" },
                "drinks" => new[] { "drink", "beverage", "smoothie", "cocktail", "juice", "tea", "coffee" },
                "salad" => new[] { "salad", "appetizer", "starter", "cold" },
                "soup" => new[] { "soup", "broth", "stew" },
                "sauce" => new[] { "sauce", "dressing", "dip", "gravy" },
                "baking" => new[] { "bread", "bake", "baked", "biscuit", "loaf" },
                "snacks" => new[] { "snack", "side", "fries", "finger" },
                _ => Array.Empty<string>()
            };

            if (keywords.Length > 0)
            {
                q = q.Where(r => keywords.Any(kw => 
                    (r.Title != null && EF.Functions.ILike(r.Title, $"%{kw}%")) || 
                    (r.Description != null && EF.Functions.ILike(r.Description, $"%{kw}%"))));
            }
        }

        if (!string.IsNullOrWhiteSpace(cursor))
        {
            if (!TryParseAdminCursor(cursor, out var cursorCreatedAt, out var cursorId))
            {
                return BadRequest400("无效的 cursor", new List<string> { "cursor 格式应为 '{ticks}:{guid}'" });
            }

            q = q.Where(r =>
                r.CreatedAt < cursorCreatedAt ||
                (r.CreatedAt == cursorCreatedAt && r.Id.CompareTo(cursorId) < 0));
        }

        var take = limit > 0 ? limit : 50;
        var ordered = q.OrderByDescending(r => r.CreatedAt).ThenByDescending(r => r.Id);
        var recipes = await ordered.Take(take + 1).ToListAsync();

        string? nextCursor = null;
        if (recipes.Count > take)
        {
            var last = recipes[take - 1];
            nextCursor = BuildAdminCursor(last.CreatedAt, last.Id);
            recipes = recipes.Take(take).ToList();
        }

        if (excludeViewed && recipes.Count > 0)
        {
            try
            {
                var recipeIds = recipes.Select(r => r.Id).ToList();
                var existingIds = await _db.EditorViewedRecipes
                    .Where(v => v.EditorId == currentGuid && recipeIds.Contains(v.RecipeId))
                    .Select(v => v.RecipeId)
                    .ToListAsync();

                var now = DateTime.UtcNow;
                var toInsert = recipeIds
                    .Where(id => !existingIds.Contains(id))
                    .Select(id => new EditorViewedRecipe
                    {
                        Id = Guid.NewGuid(),
                        EditorId = currentGuid,
                        RecipeId = id,
                        CreatedAt = now,
                        UpdatedAt = now
                    })
                    .ToList();

                if (toInsert.Count > 0)
                {
                    await _db.EditorViewedRecipes.AddRangeAsync(toInsert);
                    await _db.SaveChangesAsync();
                }
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Failed to persist admin viewed recipes for editor {EditorId}", currentGuid);
            }
        }

        var items = recipes.Select(r => MapRecipe(r, false)).ToList();
        var data = new AdminRecipeListResponseDto
        {
            Items = items,
            NextCursor = nextCursor
        };
        return Ok200(data, "获取管理员食谱列表成功");
    }

    /// <summary>
    /// 获取最新 Editor 推荐食谱
    /// </summary>
    [HttpGet("editor-recommendation")]
    [ProducesResponseType(typeof(ApiResponse<RecipeResponseDto>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetLatestEditorRecommendation([FromQuery] string? locale = null)
    {
        var latest = await _db.EditorRecommendations
            .Include(er => er.Recipe).ThenInclude(r => r.RecipeIngredients).ThenInclude(ri => ri.Ingredient)
            .Include(er => er.Recipe).ThenInclude(r => r.Steps)
            .OrderByDescending(er => er.UpdatedAt)
            .ThenByDescending(er => er.CreatedAt)
            .ThenByDescending(er => er.Id)
            .FirstOrDefaultAsync();

        if (latest == null)
        {
            return NotFound404("未找到 Editor 推荐");
        }

        var effectiveUserId = Guid.Parse(GetCurrentUserId());
        var favoriteIds = await GetFavoriteRecipeIdsAsync(effectiveUserId, new[] { latest.RecipeId });
        var recipes = new List<Recipe> { latest.Recipe };
        var (recipeTranslations, stepTranslations, ingredientTranslations) = await GetTranslationsAsync(recipes, locale);
        var data = MapRecipe(
            latest.Recipe, 
            favoriteIds.Contains(latest.RecipeId),
            recipeTranslations.TryGetValue(latest.RecipeId, out var rt) ? rt : null,
            stepTranslations,
            ingredientTranslations);
        return Ok200(data, "获取 Editor 推荐成功");
    }

    /// <summary>
    /// 设置 Editor 推荐食谱（仅管理员）
    /// </summary>
    [HttpPost("editor-recommendation")]
    [ProducesResponseType(typeof(ApiResponse<RecipeResponseDto>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status403Forbidden)]
    public async Task<IActionResult> SetEditorRecommendation([FromBody] EditorRecommendationRequest request)
    {
        if (request == null || string.IsNullOrWhiteSpace(request.RecipeId))
        {
            return BadRequest400("RecipeId 不能为空");
        }

        var currentUserId = GetCurrentUserId();
        if (!Guid.TryParse(currentUserId, out var currentGuid))
        {
            return Unauthorized401("未授权");
        }

        var currentUser = await _db.Users.FindAsync(currentGuid);
        if (currentUser == null)
        {
            return Unauthorized401("用户不存在");
        }

        if (!currentUser.IsAdmin)
        {
            return Forbidden403("仅管理员可访问此接口");
        }

        if (!Guid.TryParse(request.RecipeId, out var recipeGuid))
        {
            return BadRequest400("RecipeId 无效");
        }

        var recipe = await _db.Recipes
            .Include(r => r.RecipeIngredients).ThenInclude(ri => ri.Ingredient)
            .Include(r => r.Steps)
            .FirstOrDefaultAsync(r => r.Id == recipeGuid);
        if (recipe == null)
        {
            return NotFound404($"Recipe (ID: {request.RecipeId}) 不存在");
        }

        var now = DateTime.UtcNow;
        var existing = await _db.EditorRecommendations
            .FirstOrDefaultAsync(er => er.EditorId == currentGuid && er.RecipeId == recipeGuid);
        if (existing != null)
        {
            existing.UpdatedAt = now;
        }
        else
        {
            var newRecord = new EditorRecommendation
            {
                Id = Guid.NewGuid(),
                EditorId = currentGuid,
                RecipeId = recipeGuid,
                CreatedAt = now,
                UpdatedAt = now
            };
            await _db.EditorRecommendations.AddAsync(newRecord);
        }

        await _db.SaveChangesAsync();

        var favoriteIds = await GetFavoriteRecipeIdsAsync(currentGuid, new[] { recipeGuid });
        var data = MapRecipe(recipe, favoriteIds.Contains(recipeGuid));
        return Ok200(data, "已更新 Editor 推荐");
    }

    private static string BuildAdminCursor(DateTime createdAt, Guid id)
    {
        var ticks = createdAt.Kind == DateTimeKind.Utc
            ? createdAt.Ticks
            : createdAt.ToUniversalTime().Ticks;
        return $"{ticks}:{id}";
    }

    private static bool TryParseAdminCursor(string cursor, out DateTime createdAt, out Guid id)
    {
        createdAt = default;
        id = default;

        var parts = cursor.Split(':', 2);
        if (parts.Length != 2) return false;
        if (!long.TryParse(parts[0], out var ticks)) return false;
        if (!Guid.TryParse(parts[1], out id)) return false;

        createdAt = new DateTime(ticks, DateTimeKind.Utc);
        return true;
    }
    [HttpGet("imported")]
    [ProducesResponseType(typeof(ApiResponse<IEnumerable<ImportedRecipeResponseDto>>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetImportedRecipes()
    {
        var userIdString = GetCurrentUserId();
        var userId = Guid.Parse(userIdString);
        _logger.LogInformation("🔍 [GetImportedRecipes] Current UserId: {UserId}, IsAuthenticated: {IsAuthenticated}", 
            userIdString, IsAuthenticated());
        
        var importedRecipes = await _db.ImportedRecipes
            .Where(r => r.UserId == userId && !r.IsDeleted)
            .Include(r => r.Ingredients)
                .ThenInclude(ri => ri.Ingredient)
            .Include(r => r.Steps)
            .OrderByDescending(r => r.CreatedAt)
            .ToListAsync();

        var result = importedRecipes.Select(r => new ImportedRecipeResponseDto
        {
            Id = r.Id.ToString(),
            UserId = r.UserId.ToString(),
            SourceUrl = r.SourceUrl,
            Title = r.Title,
            Description = r.Description,
            Servings = r.Servings,
            TotalTime = r.TotalTime,
            TotalCalories = r.TotalCalories,
            ImageUri = r.ImageUri,
            Difficulty = r.Difficulty,
            Rating = r.Rating,
            IsFavorite = r.IsFavorite,
            IsVerified = r.IsVerified,
            IsPromoted = r.IsPromoted,
            QualityScore = r.QualityScore,
            ImportStatus = r.ImportStatus,
            ImportError = r.ImportError,
            CreatedAt = r.CreatedAt,
            UpdatedAt = r.UpdatedAt,
            Ingredients = r.Ingredients
                .Where(ri => !ri.IsDeleted)
                .Select(ri => new ImportedRecipeIngredientDto
                {
                    Id = ri.Id.ToString(),
                    IngredientId = ri.IngredientId?.ToString(),
                    OriginalText = ri.OriginalText,
                    ParsedName = ri.ParsedName,
                    Quantity = ri.Quantity,
                    Unit = ri.Unit,
                    IngredientName = ri.Ingredient?.Name
                })
                .ToList(),
            Steps = r.Steps
                .Where(s => !s.IsDeleted)
                .OrderBy(s => s.StepNumber)
                .Select(s => new RecipeStepDto
                {
                    StepNumber = s.StepNumber,
                    Description = s.Description ?? string.Empty,
                    StepMinutes = s.StepMinutes
                })
                .ToList()
        }).ToList();

        return Ok200(result, "获取导入食谱列表成功");
    }

    /// <summary>
    /// 根据ID获取导入食谱详情
    /// </summary>
    /// <param name="id">导入食谱ID</param>
    /// <returns>导入食谱详情</returns>
    /// <response code="200">成功返回导入食谱详情</response>
    /// <response code="404">导入食谱不存在</response>
    [HttpGet("imported/{id}")]
    [ProducesResponseType(typeof(ApiResponse<ImportedRecipeResponseDto>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetImportedRecipeById(string id)
    {
        if (!Guid.TryParse(id, out var recipeId))
        {
            return BadRequest400("Invalid recipe ID format");
        }

        var userId = Guid.Parse(GetCurrentUserId());
        
        var importedRecipe = await _db.ImportedRecipes
            .Where(r => r.Id == recipeId && r.UserId == userId && !r.IsDeleted)
            .Include(r => r.Ingredients)
                .ThenInclude(ri => ri.Ingredient)
            .Include(r => r.Steps)
            .FirstOrDefaultAsync();

        if (importedRecipe == null)
        {
            return NotFound404($"Imported recipe (ID: {id}) not found");
        }

        var result = new ImportedRecipeResponseDto
        {
            Id = importedRecipe.Id.ToString(),
            UserId = importedRecipe.UserId.ToString(),
            SourceUrl = importedRecipe.SourceUrl,
            Title = importedRecipe.Title,
            Description = importedRecipe.Description,
            Servings = importedRecipe.Servings,
            TotalTime = importedRecipe.TotalTime,
            TotalCalories = importedRecipe.TotalCalories,
            ImageUri = importedRecipe.ImageUri,
            Difficulty = importedRecipe.Difficulty,
            Rating = importedRecipe.Rating,
            IsFavorite = importedRecipe.IsFavorite,
            IsVerified = importedRecipe.IsVerified,
            IsPromoted = importedRecipe.IsPromoted,
            QualityScore = importedRecipe.QualityScore,
            ImportStatus = importedRecipe.ImportStatus,
            ImportError = importedRecipe.ImportError,
            CreatedAt = importedRecipe.CreatedAt,
            UpdatedAt = importedRecipe.UpdatedAt,
            Ingredients = importedRecipe.Ingredients
                .Where(ri => !ri.IsDeleted)
                .Select(ri => new ImportedRecipeIngredientDto
                {
                    Id = ri.Id.ToString(),
                    IngredientId = ri.IngredientId?.ToString(),
                    OriginalText = ri.OriginalText,
                    ParsedName = ri.ParsedName,
                    Quantity = ri.Quantity,
                    Unit = ri.Unit,
                    IngredientName = ri.Ingredient?.Name
                })
                .ToList(),
            Steps = importedRecipe.Steps
                .Where(s => !s.IsDeleted)
                .OrderBy(s => s.StepNumber)
                .Select(s => new RecipeStepDto
                {
                    StepNumber = s.StepNumber,
                    Description = s.Description ?? string.Empty,
                    StepMinutes = s.StepMinutes
                })
                .ToList()
        };

        return Ok200(result, "获取导入食谱详情成功");
    }

    private async Task<HashSet<Guid>> GetFavoriteRecipeIdsAsync(Guid userId, IEnumerable<Guid> recipeIds)
    {
        var idList = recipeIds.Distinct().ToList();
        if (!idList.Any())
        {
            return new HashSet<Guid>();
        }

        var favorites = await _db.UserFavorites
            .Where(f => f.UserId == userId && idList.Contains(f.RecipeId))
            .Select(f => f.RecipeId)
            .ToListAsync();

        return favorites.ToHashSet();
    }

    /// <summary>
    /// 获取食谱翻译数据
    /// </summary>
    private async Task<(
        Dictionary<Guid, RecipeTranslation> RecipeTranslations,
        Dictionary<Guid, RecipeStepTranslation> StepTranslations,
        Dictionary<Guid, IngredientTranslation> IngredientTranslations
    )> GetTranslationsAsync(IEnumerable<Recipe> recipes, string? locale)
    {
        var recipeTranslations = new Dictionary<Guid, RecipeTranslation>();
        var stepTranslations = new Dictionary<Guid, RecipeStepTranslation>();
        var ingredientTranslations = new Dictionary<Guid, IngredientTranslation>();

        if (string.IsNullOrEmpty(locale) || locale == "en")
        {
            return (recipeTranslations, stepTranslations, ingredientTranslations);
        }

        var recipeList = recipes.ToList();
        var recipeIds = recipeList.Select(r => r.Id).ToList();
        var stepIds = recipeList.SelectMany(r => r.Steps.Select(s => s.Id)).ToList();
        var ingredientIds = recipeList.SelectMany(r => r.RecipeIngredients.Select(ri => ri.IngredientId)).Distinct().ToList();

        // 获取食谱翻译
        var rTranslations = await _db.RecipeTranslations
            .Where(rt => recipeIds.Contains(rt.RecipeId) && rt.Locale == locale)
            .ToListAsync();
        foreach (var rt in rTranslations)
        {
            recipeTranslations[rt.RecipeId] = rt;
        }

        // 获取步骤翻译
        var sTranslations = await _db.RecipeStepTranslations
            .Where(st => stepIds.Contains(st.RecipeStepId) && st.Locale == locale)
            .ToListAsync();
        foreach (var st in sTranslations)
        {
            stepTranslations[st.RecipeStepId] = st;
        }

        // 获取食材翻译
        var iTranslations = await _db.IngredientTranslations
            .Where(it => ingredientIds.Contains(it.IngredientId) && it.Locale == locale)
            .ToListAsync();
        foreach (var it in iTranslations)
        {
            ingredientTranslations[it.IngredientId] = it;
        }

        return (recipeTranslations, stepTranslations, ingredientTranslations);
    }

    /// <summary>
    /// 将食谱列表映射为带翻译的响应 DTO 列表
    /// </summary>
    private List<RecipeResponseDto> MapRecipesWithTranslations(
        IEnumerable<Recipe> recipes,
        HashSet<Guid> favoriteIds,
        Dictionary<Guid, RecipeTranslation> recipeTranslations,
        Dictionary<Guid, RecipeStepTranslation> stepTranslations,
        Dictionary<Guid, IngredientTranslation> ingredientTranslations)
    {
        return recipes.Select(r => MapRecipe(
            r,
            favoriteIds.Contains(r.Id),
            recipeTranslations.TryGetValue(r.Id, out var rt) ? rt : null,
            stepTranslations,
            ingredientTranslations
        )).ToList();
    }

    private static RecipeResponseDto MapRecipe(Recipe recipe, bool isFavorite)
    {
        return MapRecipe(recipe, isFavorite, null, null, null);
    }

    private static RecipeResponseDto MapRecipe(
        Recipe recipe, 
        bool isFavorite,
        RecipeTranslation? recipeTranslation,
        Dictionary<Guid, RecipeStepTranslation>? stepTranslations,
        Dictionary<Guid, IngredientTranslation>? ingredientTranslations)
    {
        return new RecipeResponseDto
        {
            Id = recipe.Id.ToString(),
            Title = recipeTranslation?.Title ?? recipe.Title,
            Description = recipeTranslation?.Description ?? recipe.Description,
            Servings = recipe.Servings,
            TotalTime = recipe.TotalTime,
            TotalCalories = recipe.TotalCalories,
            Difficulty = recipe.Difficulty,
            IsFavorite = isFavorite,
            ImageUri = recipe.ImageUri,
            CreatedAt = recipe.CreatedAt,
            UpdatedAt = recipe.UpdatedAt,
            Ingredients = recipe.RecipeIngredients
                .Where(ri => ri.Ingredient != null)
                .Select(ri => new RecipeIngredientDto
                {
                    Name = ingredientTranslations != null && ingredientTranslations.TryGetValue(ri.IngredientId, out var it) 
                        ? it.Name 
                        : ri.Ingredient.Name,
                    Quantity = ri.Quantity,
                    Unit = ri.Unit
                }).ToList(),
            Steps = recipe.Steps
                .OrderBy(s => s.StepNumber)
                .Select(s => new RecipeStepDto
                {
                    StepNumber = s.StepNumber,
                    Description = stepTranslations != null && stepTranslations.TryGetValue(s.Id, out var st) 
                        ? st.Description ?? s.Description ?? string.Empty 
                        : s.Description ?? string.Empty,
                    StepMinutes = s.StepMinutes
                }).ToList()
        };
    }

    private static List<Guid> ParseExcludeIds(IEnumerable<string>? excludeIds)
    {
        var result = new HashSet<Guid>();
        if (excludeIds == null) return result.ToList();

        foreach (var entry in excludeIds)
        {
            if (string.IsNullOrWhiteSpace(entry)) continue;
            var parts = entry.Split(
                ',',
                StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            foreach (var part in parts)
            {
                if (Guid.TryParse(part, out var id))
                {
                    result.Add(id);
                }
            }
        }

        return result.ToList();
    }

    private static (DateTime Start, DateTime End) GetUtcTodayWindow()
    {
        var start = DateTime.UtcNow.Date;
        return (start, start.AddDays(1));
    }

    private async Task<List<Recipe>> LoadRecipesByIdsAsync(
        IReadOnlyCollection<Guid> recipeIds,
        Guid viewerId,
        bool viewerIsAdmin)
    {
        if (recipeIds.Count == 0)
        {
            return new List<Recipe>();
        }

        var recipes = await _db.Recipes
            .Include(r => r.RecipeIngredients).ThenInclude(ri => ri.Ingredient)
            .Include(r => r.Steps)
            .Where(r => recipeIds.Contains(r.Id) &&
                (r.UserId == null || r.UserId == viewerId || viewerIsAdmin))
            .ToListAsync();

        var lookup = recipes.ToDictionary(r => r.Id);
        var ordered = new List<Recipe>(recipeIds.Count);
        foreach (var recipeId in recipeIds)
        {
            if (lookup.TryGetValue(recipeId, out var recipe))
            {
                ordered.Add(recipe);
            }
        }

        return ordered;
    }
}
