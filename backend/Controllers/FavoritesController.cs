using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Overcooked.API.Data;
using Overcooked.API.Dtos.Requests;
using Overcooked.API.Dtos.Responses;
using Overcooked.API.Models;
using Overcooked.API.Services;

namespace Overcooked.API.Controllers;

/// <summary>
/// 收藏控制器
/// - 支援收藏/取消收藏
/// - 若传入的 RecipeId 不存在，可携带 recipe payload 自动创建属于当前用户的食谱后再收藏
/// </summary>
public class FavoritesController : BaseController
{
    private readonly ApplicationDbContext _db;
    private readonly RecipeService _recipeService;
    private readonly ILogger<FavoritesController> _logger;

    public FavoritesController(
        ApplicationDbContext db,
        RecipeService recipeService,
        ILogger<FavoritesController> logger)
    {
        _db = db;
        _recipeService = recipeService;
        _logger = logger;
    }

    /// <summary>
    /// 获取当前用户的收藏列表
    /// </summary>
    [HttpGet]
    [ProducesResponseType(typeof(ApiResponse<IEnumerable<RecipeResponseDto>>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetFavorites([FromQuery] int limit = 50)
    {
        var effectiveUserId = Guid.Parse(GetCurrentUserId());
        var take = limit > 0 ? Math.Min(limit, 200) : 50;
        var isAdmin = await _db.Users.AnyAsync(u => u.Id == effectiveUserId && u.IsAdmin);

        var favorites = await _db.UserFavorites
            .Where(f => f.UserId == effectiveUserId &&
                (f.Recipe.UserId == null || f.Recipe.UserId == effectiveUserId || isAdmin))
            .OrderByDescending(f => f.UpdatedAt)
            .ThenByDescending(f => f.CreatedAt)
            .Include(f => f.Recipe).ThenInclude(r => r.RecipeIngredients).ThenInclude(ri => ri.Ingredient)
            .Include(f => f.Recipe).ThenInclude(r => r.Steps)
            .Take(take)
            .ToListAsync();

        var data = favorites.Select(f => MapRecipe(f.Recipe, isFavorite: true)).ToList();
        return Ok200(data, "获取收藏列表成功");
    }

    /// <summary>
    /// 获取当前用户对某个食谱的收藏状态
    /// </summary>
    [HttpGet("{recipeId}")]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status200OK)]
    public async Task<IActionResult> GetFavoriteStatus(string recipeId)
    {
        var effectiveUserId = Guid.Parse(GetCurrentUserId());

        if (!Guid.TryParse(recipeId, out var recipeGuid))
        {
            return Ok200(new { recipeId, isFavorite = false }, "RecipeId 无效，默认未收藏");
        }

        var isFavorite = await _db.UserFavorites.AnyAsync(f =>
            f.UserId == effectiveUserId && f.RecipeId == recipeGuid);

        return Ok200(new { recipeId = recipeGuid.ToString(), isFavorite }, "获取收藏状态成功");
    }

    /// <summary>
    /// 切换收藏状态（收藏 / 取消收藏）
    /// - 若 RecipeId 存在：直接切换
    /// - 若 RecipeId 不存在或无效：需要提供 recipe payload，会先创建食谱（归属当前用户）再收藏
    /// </summary>
    [HttpPost("toggle")]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status200OK)]
    public async Task<IActionResult> ToggleFavorite([FromBody] ToggleFavoriteRequest request)
    {
        var userIdRaw = GetCurrentUserId();
        if (!Guid.TryParse(userIdRaw, out var effectiveUserId))
        {
            return Unauthorized401();
        }

        var recipeIdInput = request.RecipeId?.Trim();
        Guid recipeId;

        if (!string.IsNullOrEmpty(recipeIdInput) && Guid.TryParse(recipeIdInput, out var parsedRecipeId))
        {
            var isAdmin = await _db.Users.AnyAsync(u => u.Id == effectiveUserId && u.IsAdmin);
            var exists = await _db.Recipes.AnyAsync(r =>
                r.Id == parsedRecipeId &&
                (r.UserId == null || r.UserId == effectiveUserId || isAdmin));
            if (exists)
            {
                recipeId = parsedRecipeId;
            }
            else if (request.Recipe != null)
            {
                var created = await _recipeService.CreateAsync(request.Recipe, userIdRaw);
                recipeId = Guid.Parse(created.Id);
            }
            else
            {
                return NotFound404($"Recipe (ID: {recipeIdInput}) 不存在");
            }
        }
        else
        {
            if (request.Recipe == null)
            {
                return BadRequest400("RecipeId 无效，且未提供 recipe 数据");
            }

            var created = await _recipeService.CreateAsync(request.Recipe, userIdRaw);
            recipeId = Guid.Parse(created.Id);
        }

        var existing = await _db.UserFavorites
            .FirstOrDefaultAsync(f => f.UserId == effectiveUserId && f.RecipeId == recipeId);

        var now = DateTime.UtcNow;
        bool isFavorite;

        if (existing == null)
        {
            await _db.UserFavorites.AddAsync(new UserFavorite
            {
                Id = Guid.NewGuid(),
                UserId = effectiveUserId,
                RecipeId = recipeId,
                CreatedAt = now,
                UpdatedAt = now
            });
            await _db.SaveChangesAsync();
            isFavorite = true;
        }
        else
        {
            _db.UserFavorites.Remove(existing);
            await _db.SaveChangesAsync();
            isFavorite = false;
        }

        _logger.LogInformation("Favorite toggled. User: {UserId}, Recipe: {RecipeId}, IsFavorite: {IsFavorite}",
            effectiveUserId, recipeId, isFavorite);

        return Ok200(
            new { recipeId = recipeId.ToString(), isFavorite },
            isFavorite ? "已收藏" : "已取消收藏");
    }

    private static RecipeResponseDto MapRecipe(Recipe recipe, bool isFavorite)
    {
        return new RecipeResponseDto
        {
            Id = recipe.Id.ToString(),
            Title = recipe.Title,
            Description = recipe.Description,
            Servings = recipe.Servings,
            TotalTime = recipe.TotalTime,
            TotalCalories = recipe.TotalCalories,
            IsFavorite = isFavorite,
            ImageUri = recipe.ImageUri,
            CreatedAt = recipe.CreatedAt,
            UpdatedAt = recipe.UpdatedAt,
            Ingredients = recipe.RecipeIngredients
                .Where(ri => ri.Ingredient != null)
                .Select(ri => new RecipeIngredientDto
                {
                    Name = ri.Ingredient.Name,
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
}

