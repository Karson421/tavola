using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Overcooked.API.Data;
using Overcooked.API.Dtos.Responses;
using Overcooked.API.Repository;

namespace Overcooked.API.Controllers;

/// <summary>
/// 提供單一食譜的步驟查詢 (GET)
/// 路由: /api/recipes/{id}/steps
/// </summary>
[ApiController]
[Route("api/recipes")]
public class RecipeStepsController : BaseController
{
    private readonly IRecipeRepository _recipeRepository;
    private readonly ApplicationDbContext _db;

    public RecipeStepsController(IRecipeRepository recipeRepository, ApplicationDbContext db)
    {
        _recipeRepository = recipeRepository;
        _db = db;
    }

    /// <summary>
    /// 取得食譜的步驟列表；若未找到則回傳 404。
    /// </summary>
    [HttpGet("{id}/steps")]
    [ProducesResponseType(typeof(ApiResponse<IEnumerable<RecipeStepDto>>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetSteps(string id, [FromQuery] string? userId)
    {
        var recipe = await _recipeRepository.GetByIdAsync(id);
        if (recipe == null)
        {
            return NotFound404($"Recipe (ID: {id}) 不存在");
        }

        // Private recipes are only visible to their owner or an admin.
        if (recipe.UserId != null)
        {
            Guid? viewerId = null;
            try
            {
                if (Guid.TryParse(GetCurrentUserId(), out var parsedViewerId))
                {
                    viewerId = parsedViewerId;
                }
            }
            catch (UnauthorizedAccessException)
            {
                // Anonymous visitor: treated as no access below.
            }

            var canView = viewerId.HasValue &&
                (recipe.UserId == viewerId.Value ||
                 await _db.Users.AnyAsync(u => u.Id == viewerId.Value && u.IsAdmin));
            if (!canView)
            {
                return NotFound404($"Recipe (ID: {id}) 不存在");
            }
        }

        var steps = recipe.Steps
            .OrderBy(s => s.StepNumber)
            .Select(s => new RecipeStepDto
            {
                StepNumber = s.StepNumber,
                Description = s.Description ?? string.Empty,
                StepMinutes = s.StepMinutes
            })
            .ToList();

        return Ok200(steps, "获取食谱步骤成功");
    }
}
