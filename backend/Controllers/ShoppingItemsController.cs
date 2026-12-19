using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Overcooked.API.Data;
using Overcooked.API.Dtos.Requests;
using Overcooked.API.Dtos.Responses;
using Overcooked.API.Models;
using Overcooked.API.Repository;

namespace Overcooked.API.Controllers;

/// <summary>
/// 购物车控制器
/// </summary>
[ApiController]
[Route("api/shopping-items")]
public class ShoppingItemsController : BaseController
{
    private readonly ApplicationDbContext _db;
    private readonly ILogger<ShoppingItemsController> _logger;
    private readonly IRecipeRepository _recipeRepository;

    public ShoppingItemsController(
        ApplicationDbContext db, 
        ILogger<ShoppingItemsController> logger,
        IRecipeRepository recipeRepository)
    {
        _db = db;
        _logger = logger;
        _recipeRepository = recipeRepository;
    }

    /// <summary>
    /// 获取当前用户的所有购物车项目
    /// 注意：会将IngredientId转换为IngredientName（标准食材名称）返回给前端
    /// </summary>
    [HttpGet]
    [ProducesResponseType(typeof(ApiResponse<List<ShoppingItemResponseDto>>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> GetAll()
    {
        var userIdString = GetCurrentUserId();
        var isAuthenticated = IsAuthenticated();
        
        _logger.LogInformation("🔍 [GetAll] 获取购物车项目 - IsAuthenticated: {IsAuthenticated}, UserIdString: {UserIdString}", 
            isAuthenticated, userIdString);
        
        if (!Guid.TryParse(userIdString, out var userId))
        {
            _logger.LogWarning("⚠️ [GetAll] 用户ID格式无效: {UserIdString}", userIdString);
            return BadRequest400("用户ID无效");
        }

        // 获取购物车项目，包含关联的Ingredient信息
        var shoppingItems = await _db.ShoppingItems
            .Where(s => s.UserId == userId)
            .Include(s => s.Ingredient) // 包含Ingredient导航属性，以便获取Name
            .OrderBy(s => s.CreatedAt)
            .ToListAsync();

        // 转换为DTO，将IngredientId转换为IngredientName
        var result = shoppingItems.Select(MapShoppingItem).ToList();
        
        _logger.LogInformation("✅ [GetAll] 获取购物车项目成功 - 用户ID: {UserId}, 项目数量: {Count}, IsAuthenticated: {IsAuthenticated}", 
            userId, result.Count, isAuthenticated);
        
        // 记录每个项目的详细信息（仅开发环境）
        if (result.Count > 0)
        {
            _logger.LogDebug("📦 [GetAll] 购物车项目详情: {Items}", 
                string.Join(", ", result.Select(r => $"ID={r.Id}, Name={r.IngredientName}, Qty={r.Quantity}")));
        }
        
        return Ok200(result, "获取成功");
    }

    /// <summary>
    /// 创建购物车项目
    /// </summary>
    [HttpPost]
    [ProducesResponseType(typeof(ApiResponse<ShoppingItemResponseDto>), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> Create([FromBody] CreateShoppingItemRequest? request)
    {
        if (request == null)
        {
            return BadRequest400("请求体不能为空");
        }

        if (!Guid.TryParse(GetCurrentUserId(), out var userId))
        {
            return BadRequest400("用户ID无效");
        }

        if (request.Quantity <= 0)
        {
            return BadRequest400("数量必须大于0");
        }

        if (string.IsNullOrWhiteSpace(request.IngredientName) && string.IsNullOrWhiteSpace(request.IngredientId))
        {
            return BadRequest400("必须提供食材名称或食材ID");
        }

        Guid? ingredientId = null;

        // 如果提供了 IngredientId，直接使用
        if (!string.IsNullOrWhiteSpace(request.IngredientId))
        {
            if (!Guid.TryParse(request.IngredientId, out var parsedId))
            {
                return BadRequest400("食材ID格式无效");
            }
            ingredientId = parsedId;
        }
        // 如果提供了 IngredientName，查找或创建食材
        else if (!string.IsNullOrWhiteSpace(request.IngredientName))
        {
            try
            {
                var ingredient = await FindOrCreateDisplayIngredientAsync(request.IngredientName);
                ingredientId = ingredient.Id;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "查找或创建食材失败: {IngredientName}", request.IngredientName);
                return BadRequest400($"处理食材失败: {ex.Message}");
            }
        }

        var shoppingItem = new ShoppingItem
        {
            Id = Guid.NewGuid(),
            UserId = userId,
            IngredientId = ingredientId,
            Quantity = request.Quantity,
            Unit = request.Unit,
            IsPurchased = request.IsPurchased,
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };

        _db.ShoppingItems.Add(shoppingItem);
        await _db.SaveChangesAsync();

        // 重新加载以包含 Ingredient 导航属性
        await _db.Entry(shoppingItem)
            .Reference(s => s.Ingredient)
            .LoadAsync();

        var result = MapShoppingItem(shoppingItem);
        // 简化日志：只在 Debug 级别记录详细信息
        _logger.LogDebug("创建购物车项目: 用户ID={UserId}, 项目ID={ItemId}, 食材={IngredientName}", 
            userId, shoppingItem.Id, request.IngredientName);
        return Created201(result, "创建成功");
    }

    /// <summary>
    /// 更新购物车项目
    /// </summary>
    [HttpPut("{id}")]
    [ProducesResponseType(typeof(ApiResponse<ShoppingItemResponseDto>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Update(string id, [FromBody] UpdateShoppingItemRequest request)
    {
        if (!Guid.TryParse(GetCurrentUserId(), out var userId))
        {
            return BadRequest400("用户ID无效");
        }

        if (!Guid.TryParse(id, out var itemId))
        {
            return BadRequest400("购物车项目ID格式无效");
        }

        var shoppingItem = await _db.ShoppingItems
            .FirstOrDefaultAsync(s => s.Id == itemId && s.UserId == userId);

        if (shoppingItem == null)
        {
            return NotFound404("购物车项目不存在");
        }

        // 更新食材ID或名称
        if (!string.IsNullOrWhiteSpace(request.IngredientId))
        {
            if (!Guid.TryParse(request.IngredientId, out var parsedId))
            {
                return BadRequest400("食材ID格式无效");
            }
            shoppingItem.IngredientId = parsedId;
        }
        else if (!string.IsNullOrWhiteSpace(request.IngredientName))
        {
            try
            {
                var ingredient = await FindOrCreateDisplayIngredientAsync(request.IngredientName);
                shoppingItem.IngredientId = ingredient.Id;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "查找或创建食材失败: {IngredientName}", request.IngredientName);
                return BadRequest400($"处理食材失败: {ex.Message}");
            }
        }

        // 更新其他字段
        if (request.Quantity.HasValue)
        {
            if (request.Quantity.Value <= 0)
            {
                return BadRequest400("数量必须大于0");
            }
            shoppingItem.Quantity = request.Quantity.Value;
        }

        if (request.Unit != null)
        {
            shoppingItem.Unit = request.Unit;
        }

        if (request.IsPurchased.HasValue)
        {
            shoppingItem.IsPurchased = request.IsPurchased.Value;
        }

        shoppingItem.UpdatedAt = DateTime.UtcNow;

        await _db.SaveChangesAsync();

        // 重新加载以包含 Ingredient 导航属性
        await _db.Entry(shoppingItem)
            .Reference(s => s.Ingredient)
            .LoadAsync();

        var result = MapShoppingItem(shoppingItem);
        _logger.LogDebug("更新购物车项目: 用户ID={UserId}, 项目ID={ItemId}", userId, itemId);
        return Ok200(result, "更新成功");
    }

    /// <summary>
    /// 删除购物车项目
    /// </summary>
    [HttpDelete("{id}")]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Delete(string id)
    {
        if (!Guid.TryParse(GetCurrentUserId(), out var userId))
        {
            return BadRequest400("用户ID无效");
        }

        if (!Guid.TryParse(id, out var itemId))
        {
            return BadRequest400("购物车项目ID格式无效");
        }

        var shoppingItem = await _db.ShoppingItems
            .FirstOrDefaultAsync(s => s.Id == itemId && s.UserId == userId);

        if (shoppingItem == null)
        {
            return NotFound404("购物车项目不存在");
        }

        _db.ShoppingItems.Remove(shoppingItem);
        await _db.SaveChangesAsync();

        _logger.LogDebug("删除购物车项目: 用户ID={UserId}, 项目ID={ItemId}", userId, itemId);
        return Ok200<object?>(null, "删除成功");
    }

    /// <summary>
    /// 将ShoppingItem实体转换为ShoppingItemResponseDto
    /// 关键：将IngredientId转换为IngredientName（标准食材名称）
    /// </summary>
    /// <summary>
    /// 保留用户输入的显示名称创建购物清单食材，避免标准化后显示与输入不一致。
    /// </summary>
    private async Task<Ingredient> FindOrCreateDisplayIngredientAsync(string rawName)
    {
        var displayName = rawName.Trim();
        var existing = await _db.Ingredients.FirstOrDefaultAsync(i => i.Name == displayName);
        if (existing != null) return existing;

        var ingredient = new Ingredient
        {
            Id = Guid.NewGuid(),
            Name = displayName,
            CreatedAt = DateTime.UtcNow,
            UpdatedAt = DateTime.UtcNow
        };
        _db.Ingredients.Add(ingredient);
        await _db.SaveChangesAsync();
        return ingredient;
    }

    private static ShoppingItemResponseDto MapShoppingItem(ShoppingItem item)
    {
        return new ShoppingItemResponseDto
        {
            Id = item.Id.ToString(),
            UserId = item.UserId.ToString(),
            IngredientId = item.IngredientId?.ToString(),
            // 关键：从关联的Ingredient获取Name，如果Ingredient为null则返回null
            IngredientName = item.Ingredient?.Name,
            Quantity = item.Quantity,
            Unit = item.Unit,
            IsPurchased = item.IsPurchased,
            CreatedAt = item.CreatedAt,
            UpdatedAt = item.UpdatedAt
        };
    }
}
