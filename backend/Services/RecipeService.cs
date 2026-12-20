using Microsoft.Extensions.Logging;
using Microsoft.EntityFrameworkCore;
using Overcooked.API.Dtos.Requests;
using Overcooked.API.Dtos.Responses;
using Overcooked.API.Models;
using Overcooked.API.Repository;
using Overcooked.API.Data;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Overcooked.API.Services;

/// <summary>
/// Recipe业务服务 - 简化版
/// 直接注入 Repository 和 Logger，移除不必要的抽象层
/// </summary>
public class RecipeService
{
    private readonly ILogger<RecipeService> _logger;
    private readonly HttpClient _httpClient;
    private readonly IRecipeRepository _recipeRepository;
    private readonly ApplicationDbContext _dbContext;

    public RecipeService(
        ILogger<RecipeService> logger,
        HttpClient httpClient,
        IRecipeRepository recipeRepository,
        ApplicationDbContext dbContext)
    {
        _logger = logger;
        _httpClient = httpClient;
        _recipeRepository = recipeRepository;
        _dbContext = dbContext;
    }

    public async Task<RecipeResponseDto?> GetByIdAsync(string id)
    {
        if (string.IsNullOrWhiteSpace(id))
        {
            return null;
        }

        var recipe = await _recipeRepository.GetByIdAsync(id);
        if (recipe == null)
        {
            return null;
        }

        return ToResponse(recipe);
    }

    private static RecipeResponseDto ToResponse(Recipe recipe)
    {
        return new RecipeResponseDto
        {
            Id = recipe.Id.ToString(),
            Title = recipe.Title,
            Description = recipe.Description,
            Servings = recipe.Servings,
            TotalTime = recipe.TotalTime,
            Difficulty = recipe.Difficulty,
            TotalCalories = recipe.TotalCalories,
            IsFavorite = false,
            ImageUri = recipe.ImageUri,
            CreatedAt = recipe.CreatedAt,
            UpdatedAt = recipe.UpdatedAt,
            Ingredients = recipe.RecipeIngredients
                .Where(ri => ri.Ingredient != null)
                .Select(ri => new RecipeIngredientDto
                {
                    Name = ri.Ingredient!.Name,
                    Quantity = ri.Quantity,
                    Unit = ri.Unit
                }).ToList(),
            Steps = recipe.Steps
                .OrderBy(s => s.StepNumber)
                .Select(s => new RecipeStepDto
                {
                    StepNumber = s.StepNumber,
                    Description = s.Description ?? string.Empty,
                    StepMinutes = s.StepMinutes
                }).ToList()
        };
    }

    public async Task<IEnumerable<RecipeResponseDto>> GetAllAsync()
    {
        var recipes = await _dbContext.Recipes.AsNoTracking()
            .Where(r => r.UserId == null)
            .OrderBy(r => r.Title).ThenBy(r => r.Id)
            .Include(r => r.RecipeIngredients).ThenInclude(i => i.Ingredient)
            .Include(r => r.Steps).AsSplitQuery().ToListAsync();
        return recipes.Select(ToResponse);
    }

    public async Task<RecipeResponseDto> CreateAsync(CreateRecipeRequest request, string userId)
    {
        // 1. 验证用户ID
        if (string.IsNullOrWhiteSpace(userId) || !Guid.TryParse(userId, out var userGuid))
        {
            throw new ArgumentException("User ID is required.");
        }

        // 2. 验证请求数据
        if (string.IsNullOrWhiteSpace(request.Title))
        {
            throw new ArgumentException("Recipe title is required.");
        }

        // 3. 创建Recipe实体
        var now = DateTime.UtcNow;
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            UserId = userGuid,
            Title = request.Title,
            Description = request.Description,
            Servings = request.Servings,
            TotalTime = request.TotalTime,
            Difficulty = request.Difficulty ?? 3,
            TotalCalories = request.TotalCalories,
            ImageUri = request.ImageUri,
            CreatedAt = now,
            UpdatedAt = now
        };

        // 4. 处理食材
        foreach (var ingredientReq in request.Ingredients)
        {
            var ingredient = await _recipeRepository.FindOrCreateIngredientAsync(ingredientReq.Name);
            
            var recipeIngredient = new RecipeIngredient
            {
                Id = Guid.NewGuid(),
                RecipeId = recipe.Id,
                IngredientId = ingredient.Id,
                Quantity = ingredientReq.Quantity,
                Unit = ingredientReq.Unit,
                CreatedAt = now,
                UpdatedAt = now,
                Ingredient = ingredient
            };

            recipe.RecipeIngredients.Add(recipeIngredient);
        }

        // 5. 处理步骤
        foreach (var stepReq in request.Steps)
        {
            var step = new RecipeStep
            {
                Id = Guid.NewGuid(),
                RecipeId = recipe.Id,
                StepNumber = stepReq.StepNumber,
                Description = stepReq.Description,
                StepMinutes = stepReq.StepMinutes,
                CreatedAt = now,
                UpdatedAt = now
            };

            recipe.Steps.Add(step);
        }

        // 6. 保存到数据库
        await _recipeRepository.AddAsync(recipe);
        _logger.LogInformation("Recipe created successfully: {RecipeId}", recipe.Id);

        // 7. 转换为DTO并返回
        return new RecipeResponseDto
        {
            Id = recipe.Id.ToString(),
            Title = recipe.Title,
            Description = recipe.Description,
            Servings = recipe.Servings,
            TotalTime = recipe.TotalTime,
            Difficulty = recipe.Difficulty,
            TotalCalories = recipe.TotalCalories,
            ImageUri = recipe.ImageUri,
            CreatedAt = recipe.CreatedAt,
            UpdatedAt = recipe.UpdatedAt,
            Ingredients = recipe.RecipeIngredients.Select(ri => new RecipeIngredientDto
            {
                Name = ri.Ingredient.Name,
                Quantity = ri.Quantity,
                Unit = ri.Unit
            }).ToList(),
            Steps = recipe.Steps.OrderBy(s => s.StepNumber).Select(s => new RecipeStepDto
            {
                StepNumber = s.StepNumber,
                Description = s.Description ?? string.Empty,
                StepMinutes = s.StepMinutes
            }).ToList()
        };
    }

    public async Task<RecipeResponseDto?> UpdateAsync(string id, UpdateRecipeRequest request)
    {
        if (string.IsNullOrWhiteSpace(id))
        {
            return null;
        }

        if (!Guid.TryParse(id, out var recipeGuid))
        {
            return null;
        }

        // Keep the child-row deletes and the parent update atomic.
        await using var transaction = _dbContext.Database.IsRelational()
            ? await _dbContext.Database.BeginTransactionAsync()
            : null;

        var recipe = await _dbContext.Recipes
            .FirstOrDefaultAsync(r => r.Id == recipeGuid);
        if (recipe == null)
        {
            return null;
        }

        if (request.Title != null)
        {
            if (string.IsNullOrWhiteSpace(request.Title))
            {
                throw new ArgumentException("Recipe title is required.");
            }
            recipe.Title = request.Title;
        }

        if (request.Description != null)
        {
            recipe.Description = request.Description;
        }

        if (request.Servings.HasValue)
        {
            recipe.Servings = request.Servings.Value;
        }

        if (request.TotalTime.HasValue)
        {
            recipe.TotalTime = request.TotalTime.Value;
        }

        if (request.Difficulty.HasValue)
        {
            recipe.Difficulty = Math.Clamp(request.Difficulty.Value, 1, 5);
        }

        if (request.TotalCalories.HasValue)
        {
            recipe.TotalCalories = request.TotalCalories.Value;
        }

        if (request.ImageUri != null)
        {
            recipe.ImageUri = request.ImageUri;
        }

        var now = DateTime.UtcNow;
        recipe.UpdatedAt = now;

        if (request.Ingredients != null)
        {
            await _dbContext.RecipeIngredients
                .Where(ri => ri.RecipeId == recipe.Id)
                .ExecuteDeleteAsync();

            var newIngredients = new List<RecipeIngredient>();
            foreach (var ingredientReq in request.Ingredients)
            {
                if (string.IsNullOrWhiteSpace(ingredientReq.Name))
                {
                    continue;
                }

                var ingredient = await _recipeRepository.FindOrCreateIngredientAsync(ingredientReq.Name);
                newIngredients.Add(new RecipeIngredient
                {
                    Id = Guid.NewGuid(),
                    RecipeId = recipe.Id,
                    IngredientId = ingredient.Id,
                    Quantity = ingredientReq.Quantity,
                    Unit = ingredientReq.Unit,
                    CreatedAt = now,
                    UpdatedAt = now
                });
            }

            if (newIngredients.Count > 0)
            {
                await _dbContext.RecipeIngredients.AddRangeAsync(newIngredients);
            }
        }

        if (request.Steps != null)
        {
            await _dbContext.RecipeSteps
                .Where(s => s.RecipeId == recipe.Id)
                .ExecuteDeleteAsync();

            var orderedSteps = request.Steps
                .Select((step, index) => new
                {
                    StepNumber = step.StepNumber ?? index + 1,
                    step.Description,
                    step.StepMinutes
                })
                .Where(s => !string.IsNullOrWhiteSpace(s.Description))
                .OrderBy(s => s.StepNumber)
                .ToList();

            var newSteps = orderedSteps.Select(stepReq => new RecipeStep
            {
                Id = Guid.NewGuid(),
                RecipeId = recipe.Id,
                StepNumber = stepReq.StepNumber,
                Description = stepReq.Description,
                StepMinutes = stepReq.StepMinutes,
                CreatedAt = now,
                UpdatedAt = now
            }).ToList();

            if (newSteps.Count > 0)
            {
                await _dbContext.RecipeSteps.AddRangeAsync(newSteps);
            }
        }

        await _dbContext.SaveChangesAsync();
        if (transaction != null)
        {
            await transaction.CommitAsync();
        }

        var reloaded = await _dbContext.Recipes
            .Include(r => r.RecipeIngredients).ThenInclude(ri => ri.Ingredient)
            .Include(r => r.Steps)
            .FirstOrDefaultAsync(r => r.Id == recipe.Id);
        if (reloaded == null)
        {
            return null;
        }

        return new RecipeResponseDto
        {
            Id = reloaded.Id.ToString(),
            Title = reloaded.Title,
            Description = reloaded.Description,
            Servings = reloaded.Servings,
            TotalTime = reloaded.TotalTime,
            Difficulty = reloaded.Difficulty,
            TotalCalories = reloaded.TotalCalories,
            ImageUri = reloaded.ImageUri,
            CreatedAt = reloaded.CreatedAt,
            UpdatedAt = reloaded.UpdatedAt,
            Ingredients = reloaded.RecipeIngredients
                .Where(ri => ri.Ingredient != null)
                .Select(ri => new RecipeIngredientDto
                {
                    Name = ri.Ingredient!.Name,
                    Quantity = ri.Quantity,
                    Unit = ri.Unit
                }).ToList(),
            Steps = reloaded.Steps
                .OrderBy(s => s.StepNumber)
                .Select(s => new RecipeStepDto
                {
                    StepNumber = s.StepNumber,
                    Description = s.Description ?? string.Empty,
                    StepMinutes = s.StepMinutes
                }).ToList()
        };
    }

    public async Task<bool> DeleteAsync(string id)
    {
        if (string.IsNullOrWhiteSpace(id) || !Guid.TryParse(id, out var recipeGuid))
        {
            return false;
        }

        var recipe = await _dbContext.Recipes
            .FirstOrDefaultAsync(r => r.Id == recipeGuid);
        if (recipe == null)
        {
            return false;
        }

        await using var transaction = _dbContext.Database.IsRelational()
            ? await _dbContext.Database.BeginTransactionAsync()
            : null;

        await _dbContext.RecipeIngredients
            .Where(ri => ri.RecipeId == recipe.Id)
            .ExecuteDeleteAsync();
        await _dbContext.RecipeSteps
            .Where(s => s.RecipeId == recipe.Id)
            .ExecuteDeleteAsync();

        _dbContext.Recipes.Remove(recipe);
        await _dbContext.SaveChangesAsync();
        if (transaction != null)
        {
            await transaction.CommitAsync();
        }

        _logger.LogInformation("Recipe deleted successfully: {RecipeId}", recipe.Id);
        return true;
    }

    /// <summary>
    /// 从URL导入食谱
    /// </summary>
    /// <param name="request">包含食谱URL的请求对象</param>
    /// <param name="userId">当前登录用户的ID</param>
    /// <returns>导入的食谱数据</returns>
    public async Task<RecipeResponseDto> ImportFromUrlAsync(ImportRecipeFromUrlRequest request, string userId)
    {
        // 1. 验证URL
        if (!Uri.TryCreate(request.SourceUrl, UriKind.Absolute, out var uri) ||
            (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
        {
            throw new ArgumentException("Invalid URL. Must be a valid HTTP or HTTPS URL.");
        }

        // 2. 验证用户ID
        if (string.IsNullOrWhiteSpace(userId))
        {
            throw new ArgumentException("User ID is required.");
        }

        // 3. 下载HTML
        _logger.LogInformation("Downloading recipe from URL: {Url} for user: {UserId}", request.SourceUrl, userId);
        string[] recipeHosts = ["www.allrecipes.com", "www.food.com", "www.bbcgoodfood.com", "www.recipetineats.com", "www.simplyrecipes.com", "www.seriouseats.com"];
        if (uri.Scheme != Uri.UriSchemeHttps || !uri.IsDefaultPort || uri.UserInfo.Length > 0 ||
            !recipeHosts.Contains(uri.IdnHost, StringComparer.OrdinalIgnoreCase))
            throw new ArgumentException("Import a secure recipe URL from Allrecipes, Food.com, BBC Good Food, RecipeTin Eats, Simply Recipes or Serious Eats.");
        var html = await _httpClient.GetStringAsync(uri);

        // 4. 解析HTML中的Recipe数据
        var extractedData = ExtractRecipeFromHtml(html);
        if (extractedData == null)
        {
            throw new InvalidOperationException("No recipe content detected in the provided URL.");
        }

        // 5. 计算质量评分
        var qualityScore = CalculateQualityScore(extractedData);

        // 6. 创建ImportedRecipe实体
        var now = DateTime.UtcNow;
        var totalTime = (extractedData.PrepTime ?? 0) + (extractedData.CookTime ?? 0);
        var userGuid = Guid.Parse(userId);
        
        var importedRecipe = new ImportedRecipe
        {
            Id = Guid.NewGuid(),
            UserId = userGuid,
            SourceUrl = request.SourceUrl,
            Title = extractedData.Title ?? "Untitled Recipe",
            Description = extractedData.Description,
            Servings = extractedData.Servings ?? 1,
            TotalTime = totalTime > 0 ? totalTime : null,
            TotalCalories = extractedData.Calories,
            ImageUri = extractedData.Image,
            Difficulty = 3, // 默认中等难度
            Rating = 0, // 默认未评分
            IsFavorite = false,
            IsVerified = false,
            IsPromoted = false,
            QualityScore = qualityScore,
            ImportStatus = "completed",
            ImportError = null,
            CreatedAt = now,
            UpdatedAt = now,
            IsDeleted = false
        };

        // 7. 处理食材（保存原始文本和解析结果）
        foreach (var ingredientStr in extractedData.Ingredients)
        {
            var parsed = ParseIngredient(ingredientStr);
            Ingredient? ingredient = null;
            
            // 尝试匹配到标准食材
            try
            {
                ingredient = await _recipeRepository.FindOrCreateIngredientAsync(parsed.Name);
            }
            catch
            {
                // 如果匹配失败，ingredient 保持为 null
            }

            var importedIngredient = new ImportedRecipeIngredient
            {
                Id = Guid.NewGuid(),
                ImportedRecipeId = importedRecipe.Id,
                IngredientId = ingredient?.Id,
                OriginalText = ingredientStr,
                ParsedName = parsed.Name,
                Quantity = parsed.Quantity,
                Unit = parsed.Unit,
                CreatedAt = now,
                UpdatedAt = now,
                IsDeleted = false
            };

            importedRecipe.Ingredients.Add(importedIngredient);
        }

        // 8. 处理步骤
        for (int i = 0; i < extractedData.Steps.Count; i++)
        {
            var step = new ImportedRecipeStep
            {
                Id = Guid.NewGuid(),
                ImportedRecipeId = importedRecipe.Id,
                StepNumber = i + 1,
                Description = extractedData.Steps[i],
                StepMinutes = null,
                CreatedAt = now,
                UpdatedAt = now,
                IsDeleted = false
            };

            importedRecipe.Steps.Add(step);
        }

        // 9. 保存到数据库
        try
        {
            _logger.LogInformation("💾 [ImportFromUrlAsync] Saving imported recipe to database: UserId={UserId}, Title={Title}, SourceUrl={SourceUrl}", 
                importedRecipe.UserId, importedRecipe.Title, importedRecipe.SourceUrl);
            
            await _dbContext.ImportedRecipes.AddAsync(importedRecipe);
            var savedCount = await _dbContext.SaveChangesAsync();
            
            _logger.LogInformation("✅ [ImportFromUrlAsync] Imported recipe saved successfully: RecipeId={RecipeId}, Title={Title}, SavedCount={SavedCount}", 
                importedRecipe.Id, importedRecipe.Title, savedCount);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "❌ [ImportFromUrlAsync] Failed to save imported recipe: Title={Title}, UserId={UserId}, Error={Error}", 
                importedRecipe.Title, importedRecipe.UserId, ex.Message);
            _logger.LogError(ex, "❌ [ImportFromUrlAsync] Stack trace: {StackTrace}", ex.StackTrace);
            throw;
        }

        // 10. 转换为DTO并返回
        return new RecipeResponseDto
        {
            Id = importedRecipe.Id.ToString(),
            Title = importedRecipe.Title,
            Description = importedRecipe.Description,
            Servings = importedRecipe.Servings,
            TotalTime = importedRecipe.TotalTime,
            TotalCalories = importedRecipe.TotalCalories,
            ImageUri = importedRecipe.ImageUri,
            CreatedAt = importedRecipe.CreatedAt,
            UpdatedAt = importedRecipe.UpdatedAt,
            Ingredients = importedRecipe.Ingredients
                .Where(ri => ri.Ingredient != null)
                .Select(ri => new RecipeIngredientDto
                {
                    Name = ri.Ingredient!.Name,
                    Quantity = ri.Quantity ?? 0,
                    Unit = ri.Unit
                })
                .Concat(importedRecipe.Ingredients
                    .Where(ri => ri.Ingredient == null && !string.IsNullOrEmpty(ri.ParsedName))
                    .Select(ri => new RecipeIngredientDto
                    {
                        Name = ri.ParsedName!,
                        Quantity = ri.Quantity ?? 0,
                        Unit = ri.Unit
                    }))
                .ToList(),
            Steps = importedRecipe.Steps
                .OrderBy(s => s.StepNumber)
                .Select(s => new RecipeStepDto
                {
                    StepNumber = s.StepNumber,
                    Description = s.Description ?? string.Empty,
                    StepMinutes = s.StepMinutes
                })
                .ToList()
        };
    }

    #region 私有辅助方法 - HTML解析相关

    private ExtractedRecipeData? ExtractRecipeFromHtml(string html)
    {
        var scriptRegex = new Regex(@"<script[^>]*type=[""']application/ld\+json[""'][^>]*>([\s\S]*?)</script>", 
            RegexOptions.IgnoreCase);
        
        var matches = scriptRegex.Matches(html);
        
        foreach (Match match in matches)
        {
            var raw = match.Groups[1].Value.Trim();
            if (string.IsNullOrEmpty(raw)) continue;

            var sanitized = Regex.Replace(raw, @"<!--|-->", "").Trim();

            try
            {
                using var jsonDoc = JsonDocument.Parse(sanitized);
                var candidate = FindRecipeCandidate(jsonDoc.RootElement);
                
                if (candidate.HasValue)
                {
                    var recipe = ParseRecipeFromJsonLd(candidate.Value);
                    if (recipe != null)
                    {
                        return recipe;
                    }
                }
            }
            catch (JsonException)
            {
                continue;
            }
        }

        return null;
    }

    private JsonElement? FindRecipeCandidate(JsonElement element)
    {
        if (element.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in element.EnumerateArray())
            {
                var found = FindRecipeCandidate(item);
                if (found.HasValue) return found;
            }
        }
        else if (element.ValueKind == JsonValueKind.Object)
        {
            if (element.TryGetProperty("@type", out var typeElement))
            {
                var types = GetStringArray(typeElement);
                if (types.Any(t => t.Equals("Recipe", StringComparison.OrdinalIgnoreCase)))
                {
                    return element;
                }
            }

            if (element.TryGetProperty("@graph", out var graphElement))
            {
                var found = FindRecipeCandidate(graphElement);
                if (found.HasValue) return found;
            }

            if (element.TryGetProperty("mainEntity", out var mainEntityElement))
            {
                var found = FindRecipeCandidate(mainEntityElement);
                if (found.HasValue) return found;
            }
        }

        return null;
    }

    private ExtractedRecipeData? ParseRecipeFromJsonLd(JsonElement recipe)
    {
        var title = GetString(recipe, "name", "headline", "alternateName", "title");
        if (string.IsNullOrWhiteSpace(title)) return null;

        var ingredients = GetStringArray(recipe, "recipeIngredient", "ingredients");
        var steps = ParseSteps(recipe);
        var image = GetImage(recipe);
        var description = GetString(recipe, "description");
        var prepTime = ParseDurationMinutes(GetString(recipe, "prepTime"));
        var cookTime = ParseDurationMinutes(GetString(recipe, "cookTime"));
        
        decimal? calories = null;
        if (recipe.TryGetProperty("nutrition", out var nutrition))
        {
            calories = GetDecimal(nutrition, "calories");
        }

        var servings = GetInt(recipe, "recipeYield");

        return new ExtractedRecipeData
        {
            Title = title,
            Ingredients = ingredients,
            Steps = steps,
            Image = image,
            Description = description,
            PrepTime = prepTime,
            CookTime = cookTime,
            Calories = calories,
            Servings = servings
        };
    }

    private List<string> ParseSteps(JsonElement recipe)
    {
        var steps = new List<string>();
        
        if (!recipe.TryGetProperty("recipeInstructions", out var instructions) &&
            !recipe.TryGetProperty("instructions", out instructions))
        {
            return steps;
        }

        void AddStep(JsonElement element)
        {
            if (element.ValueKind == JsonValueKind.String)
            {
                var text = element.GetString()?.Trim();
                if (!string.IsNullOrEmpty(text)) steps.Add(text);
            }
            else if (element.ValueKind == JsonValueKind.Object)
            {
                var text = GetString(element, "text", "name");
                if (!string.IsNullOrEmpty(text))
                {
                    steps.Add(text);
                }
                else if (element.TryGetProperty("itemListElement", out var itemList))
                {
                    foreach (var item in itemList.EnumerateArray())
                    {
                        AddStep(item);
                    }
                }
            }
        }

        if (instructions.ValueKind == JsonValueKind.Array)
        {
            foreach (var step in instructions.EnumerateArray())
            {
                AddStep(step);
            }
        }
        else
        {
            AddStep(instructions);
        }

        return steps;
    }

    private (string Name, decimal Quantity, string? Unit) ParseIngredient(string ingredientStr)
    {
        var cleaned = ingredientStr.Trim();
        var pattern1 = new Regex(@"^(\d+(?:\.\d+)?)\s+(\w+)\s+(.+)$");
        var match1 = pattern1.Match(cleaned);
        if (match1.Success)
        {
            return (
                Name: match1.Groups[3].Value.Trim(),
                Quantity: decimal.Parse(match1.Groups[1].Value),
                Unit: match1.Groups[2].Value.Trim()
            );
        }

        return (Name: cleaned, Quantity: 1, Unit: "piece");
    }

    private int? ParseDurationMinutes(string? duration)
    {
        if (string.IsNullOrEmpty(duration)) return null;

        var match = Regex.Match(duration, @"PT(?:(\d+)H)?(?:(\d+)M)?", RegexOptions.IgnoreCase);
        if (!match.Success) return null;

        var hours = match.Groups[1].Success ? int.Parse(match.Groups[1].Value) : 0;
        var minutes = match.Groups[2].Success ? int.Parse(match.Groups[2].Value) : 0;
        var total = hours * 60 + minutes;

        return total > 0 ? total : null;
    }

    #region JSON辅助方法

    private string? GetString(JsonElement element, params string[] propertyNames)
    {
        foreach (var name in propertyNames)
        {
            if (element.TryGetProperty(name, out var prop))
            {
                if (prop.ValueKind == JsonValueKind.String)
                {
                    return prop.GetString();
                }
            }
        }
        return null;
    }

    private List<string> GetStringArray(JsonElement element, params string[] propertyNames)
    {
        foreach (var name in propertyNames)
        {
            if (element.TryGetProperty(name, out var prop))
            {
                return GetStringArray(prop);
            }
        }
        return new List<string>();
    }

    private List<string> GetStringArray(JsonElement element)
    {
        var result = new List<string>();

        if (element.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in element.EnumerateArray())
            {
                if (item.ValueKind == JsonValueKind.String)
                {
                    var value = item.GetString();
                    if (!string.IsNullOrWhiteSpace(value))
                    {
                        result.Add(value);
                    }
                }
            }
        }
        else if (element.ValueKind == JsonValueKind.String)
        {
            var value = element.GetString();
            if (!string.IsNullOrWhiteSpace(value))
            {
                result.Add(value);
            }
        }

        return result;
    }

    private int? GetInt(JsonElement element, params string[] propertyNames)
    {
        foreach (var name in propertyNames)
        {
            if (element.TryGetProperty(name, out var prop))
            {
                if (prop.ValueKind == JsonValueKind.Number)
                {
                    return prop.GetInt32();
                }
                if (prop.ValueKind == JsonValueKind.String)
                {
                    var str = prop.GetString();
                    if (int.TryParse(str, out var value))
                    {
                        return value;
                    }
                }
            }
        }
        return null;
    }

    private decimal? GetDecimal(JsonElement element, params string[] propertyNames)
    {
        foreach (var name in propertyNames)
        {
            if (element.TryGetProperty(name, out var prop))
            {
                if (prop.ValueKind == JsonValueKind.Number)
                {
                    return prop.GetDecimal();
                }
                if (prop.ValueKind == JsonValueKind.String)
                {
                    var str = prop.GetString()?.Replace(" calories", "").Trim();
                    if (decimal.TryParse(str, out var value))
                    {
                        return value;
                    }
                }
            }
        }
        return null;
    }

    private string? GetImage(JsonElement recipe)
    {
        if (!recipe.TryGetProperty("image", out var imageElement) &&
            !recipe.TryGetProperty("imageUrl", out imageElement) &&
            !recipe.TryGetProperty("thumbnailUrl", out imageElement))
        {
            return null;
        }

        if (imageElement.ValueKind == JsonValueKind.String)
        {
            return imageElement.GetString();
        }

        if (imageElement.ValueKind == JsonValueKind.Array)
        {
            var first = imageElement.EnumerateArray().FirstOrDefault();
            if (first.ValueKind == JsonValueKind.String)
            {
                return first.GetString();
            }
        }

        if (imageElement.ValueKind == JsonValueKind.Object &&
            imageElement.TryGetProperty("url", out var urlProp))
        {
            return urlProp.GetString();
        }

        return null;
    }

    #endregion

    /// <summary>
    /// 计算质量评分（0-100）
    /// </summary>
    private int CalculateQualityScore(ExtractedRecipeData data)
    {
        int score = 0;

        // 有标题：+20分
        if (!string.IsNullOrWhiteSpace(data.Title))
            score += 20;

        // 有描述：+10分
        if (!string.IsNullOrWhiteSpace(data.Description))
            score += 10;

        // 有图片：+10分
        if (!string.IsNullOrWhiteSpace(data.Image))
            score += 10;

        // 有份量信息：+10分
        if (data.Servings.HasValue && data.Servings.Value > 0)
            score += 10;

        // 有总时间：+10分
        if ((data.PrepTime ?? 0) + (data.CookTime ?? 0) > 0)
            score += 10;

        // 有卡路里：+10分
        if (data.Calories.HasValue && data.Calories.Value > 0)
            score += 10;

        // 有食材列表：+15分（至少3个）
        if (data.Ingredients.Count >= 3)
            score += 15;
        else if (data.Ingredients.Count > 0)
            score += 5;

        // 有步骤列表：+15分（至少3步）
        if (data.Steps.Count >= 3)
            score += 15;
        else if (data.Steps.Count > 0)
            score += 5;

        return Math.Min(score, 100);
    }

    #endregion

    private class ExtractedRecipeData
    {
        public string? Title { get; set; }
        public List<string> Ingredients { get; set; } = new();
        public List<string> Steps { get; set; } = new();
        public string? Image { get; set; }
        public string? Description { get; set; }
        public int? PrepTime { get; set; }
        public int? CookTime { get; set; }
        public decimal? Calories { get; set; }
        public int? Servings { get; set; }
    }
}
