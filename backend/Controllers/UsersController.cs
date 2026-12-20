using Microsoft.AspNetCore.Mvc;
using Overcooked.API.Dtos.Requests;
using Overcooked.API.Dtos.Responses;
using Overcooked.API.Models;
using Overcooked.API.Data;
using Microsoft.EntityFrameworkCore;

namespace Overcooked.API.Controllers;

/// <summary>
/// 用户管理控制器
/// </summary>
public class UsersController : BaseController
{
    private readonly ApplicationDbContext _db;
    private readonly ILogger<UsersController> _logger;

    public UsersController(ApplicationDbContext db, ILogger<UsersController> logger)
    {
        _db = db;
        _logger = logger;
    }

    /// <summary>
    /// 根据ID获取用户
    /// </summary>
    /// <param name="id">用户ID</param>
    /// <returns>用户详情</returns>
    /// <response code="200">成功返回用户详情</response>
    /// <response code="404">用户不存在</response>
    [HttpGet("{id}")]
    [ProducesResponseType(typeof(ApiResponse<User>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetById(string id)
    {
        if (!Guid.TryParse(id, out var guid))
        {
            return BadRequest400("无效的用户ID");
        }

        var user = await _db.Users.FindAsync(guid);
        if (user == null)
        {
            return NotFound404($"用户 (ID: {id}) 不存在");
        }
        return Ok200(user, "获取用户成功");
    }

    /// <summary>
    /// 创建新用户
    /// </summary>
    /// <param name="user">用户信息</param>
    /// <returns>创建的用户</returns>
    /// <response code="201">成功创建用户</response>
    /// <response code="400">请求参数无效</response>
    [HttpPost]
    [ProducesResponseType(typeof(ApiResponse<User>), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status400BadRequest)]
    public async Task<IActionResult> Create([FromBody] User user)
    {
        user.Id = Guid.NewGuid();
        user.UpdatedAt = DateTime.UtcNow;

        _db.Users.Add(user);
        await _db.SaveChangesAsync();

        _logger.LogInformation("用户创建成功: {UserId}", user.Id);
        return Created201(user, "用户创建成功");
    }

    /// <summary>
    /// 更新用户信息
    /// </summary>
    /// <param name="id">用户ID</param>
    /// <param name="user">用户信息</param>
    /// <returns>无内容</returns>
    /// <response code="204">成功更新用户</response>
    /// <response code="400">ID不匹配</response>
    /// <response code="404">用户不存在</response>
    [HttpPut("{id}")]
    [ProducesResponseType(StatusCodes.Status204NoContent)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> Update(string id, [FromBody] User user)
    {
        if (!Guid.TryParse(id, out var guid))
        {
            return BadRequest400("无效的用户ID");
        }

        if (guid != user.Id)
        {
            return BadRequest400("URL中的ID与请求体中的ID不匹配");
        }

        var existingUser = await _db.Users.FindAsync(guid);
        if (existingUser == null)
        {
            return NotFound404($"用户 (ID: {id}) 不存在");
        }

        // Only client-editable profile fields are applied. Identity (Email,
        // GoogleIdentifier) and authorization flags (IsAdmin) are never taken
        // from the request body.
        existingUser.Name = user.Name;
        existingUser.HeightCm = user.HeightCm;
        existingUser.WeightKg = user.WeightKg;
        existingUser.DailyCalorieTarget = user.DailyCalorieTarget;
        existingUser.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        _logger.LogInformation("用户更新成功: {UserId}", user.Id);
        return NoContent204();
    }

    /// <summary>
    /// 根据Google ID获取用户
    /// </summary>
    /// <param name="googleId">Google标识符</param>
    /// <returns>用户详情</returns>
    /// <response code="200">成功返回用户详情</response>
    /// <response code="404">用户不存在</response>
    [HttpGet("by-google/{googleId}")]
    [ProducesResponseType(typeof(ApiResponse<User>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetByGoogleId(string googleId)
    {
        _logger.LogInformation("查找用户 GoogleIdentifier: {GoogleId}", googleId);
        var user = await _db.Users
            .Where(u => u.GoogleIdentifier == googleId)
            .FirstOrDefaultAsync();

        if (user == null)
        {
            _logger.LogWarning("未找到 GoogleIdentifier 用户: {GoogleId}", googleId);
            return NotFound404($"未找到Google ID为 {googleId} 的用户");
        }
        _logger.LogInformation("找到用户 {UserId} for GoogleIdentifier: {GoogleId}", user.Id, googleId);
        return Ok200(user, "获取用户成功");
    }

    /// <summary>
    /// 获取用户的饮食偏好/过敏清单（基于 DietaryPreferences）
    /// </summary>
    /// <param name="id">用户ID</param>
    /// <returns>偏好名称列表</returns>
    [HttpGet("{id}/dietary-preferences")]
    [ProducesResponseType(typeof(ApiResponse<UserDietaryPreferencesResponse>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetDietaryPreferences(string id)
    {
        if (!Guid.TryParse(id, out var guid))
        {
            return BadRequest400("无效的用户ID");
        }

        var exists = await _db.Users.AnyAsync(u => u.Id == guid);
        if (!exists)
        {
            return NotFound404($"用户 (ID: {id}) 不存在");
        }

        var names = await _db.UserDietaryPreferences
            .Where(udp => udp.UserId == guid)
            .Include(udp => udp.DietaryPreference)
            .Select(udp => udp.DietaryPreference.Name)
            .OrderBy(name => name)
            .ToListAsync();

        var response = new UserDietaryPreferencesResponse
        {
            UserId = id,
            Names = names
        };

        return Ok200(response, "获取饮食偏好成功");
    }

    /// <summary>
    /// 更新用户的饮食偏好/过敏清单（基于 DietaryPreferences）
    /// </summary>
    /// <param name="id">用户ID</param>
    /// <param name="request">偏好名称列表</param>
    /// <returns>更新后的偏好名称列表</returns>
    [HttpPut("{id}/dietary-preferences")]
    [ProducesResponseType(typeof(ApiResponse<UserDietaryPreferencesResponse>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> UpdateDietaryPreferences(string id, [FromBody] UpdateUserDietaryPreferencesRequest request)
    {
        if (!Guid.TryParse(id, out var guid))
        {
            return BadRequest400("无效的用户ID");
        }

        var user = await _db.Users.FindAsync(guid);
        if (user == null)
        {
            return NotFound404($"用户 (ID: {id}) 不存在");
        }

        var normalizedNames = (request.Names ?? new List<string>())
            .Select(name => name?.Trim().ToLowerInvariant())
            .Where(name => !string.IsNullOrWhiteSpace(name))
            .Select(name => name!)
            .Distinct()
            .ToList();

        if (normalizedNames.Contains("none") && normalizedNames.Count > 1)
        {
            normalizedNames = new List<string> { "none" };
        }

        var preferences = normalizedNames.Count == 0
            ? new List<DietaryPreference>()
            : await _db.DietaryPreferences
                .Where(p => normalizedNames.Contains(p.Name))
                .ToListAsync();

        if (preferences.Count != normalizedNames.Count)
        {
            var found = preferences.Select(p => p.Name).ToHashSet();
            var missing = normalizedNames.Where(name => !found.Contains(name)).ToList();
            return BadRequest400("存在未定义的偏好名称", missing);
        }

        var existing = await _db.UserDietaryPreferences
            .Where(udp => udp.UserId == guid)
            .ToListAsync();

        var desiredIds = preferences.Select(p => p.Id).ToHashSet();
        var existingIds = existing.Select(udp => udp.DietaryPreferenceId).ToHashSet();

        var toRemove = existing.Where(udp => !desiredIds.Contains(udp.DietaryPreferenceId)).ToList();
        var toAdd = desiredIds
            .Where(idValue => !existingIds.Contains(idValue))
            .Select(idValue => new UserDietaryPreference
            {
                UserId = guid,
                DietaryPreferenceId = idValue,
                CreatedAt = DateTime.UtcNow
            })
            .ToList();

        if (toRemove.Count > 0)
        {
            _db.UserDietaryPreferences.RemoveRange(toRemove);
        }

        if (toAdd.Count > 0)
        {
            await _db.UserDietaryPreferences.AddRangeAsync(toAdd);
        }

        user.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        var response = new UserDietaryPreferencesResponse
        {
            UserId = id,
            Names = preferences.Select(p => p.Name).OrderBy(name => name).ToList()
        };

        return Ok200(response, "更新饮食偏好成功");
    }

    /// <summary>
    /// 获取用户的过敏清单
    /// </summary>
    /// <param name="id">用户ID</param>
    /// <returns>过敏名称列表</returns>
    [HttpGet("{id}/allergies")]
    [ProducesResponseType(typeof(ApiResponse<UserAllergiesResponse>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> GetAllergies(string id)
    {
        if (!Guid.TryParse(id, out var guid))
        {
            return BadRequest400("无效的用户ID");
        }

        var exists = await _db.Users.AnyAsync(u => u.Id == guid);
        if (!exists)
        {
            return NotFound404($"用户 (ID: {id}) 不存在");
        }

        var names = await _db.UserAllergies
            .Where(ua => ua.UserId == guid)
            .Include(ua => ua.Allergy)
            .Select(ua => ua.Allergy.Name)
            .OrderBy(name => name)
            .ToListAsync();

        var response = new UserAllergiesResponse
        {
            UserId = id,
            Names = names
        };

        return Ok200(response, "获取过敏清单成功");
    }

    /// <summary>
    /// 更新用户的过敏清单
    /// </summary>
    /// <param name="id">用户ID</param>
    /// <param name="request">过敏名称列表</param>
    /// <returns>更新后的过敏名称列表</returns>
    [HttpPut("{id}/allergies")]
    [ProducesResponseType(typeof(ApiResponse<UserAllergiesResponse>), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(typeof(ApiResponse<object>), StatusCodes.Status404NotFound)]
    public async Task<IActionResult> UpdateAllergies(string id, [FromBody] UpdateUserAllergiesRequest request)
    {
        if (!Guid.TryParse(id, out var guid))
        {
            return BadRequest400("无效的用户ID");
        }

        var user = await _db.Users.FindAsync(guid);
        if (user == null)
        {
            return NotFound404($"用户 (ID: {id}) 不存在");
        }

        var normalizedNames = (request.Names ?? new List<string>())
            .Select(name => name?.Trim().ToLowerInvariant())
            .Where(name => !string.IsNullOrWhiteSpace(name))
            .Select(name => name!)
            .Distinct()
            .ToList();

        var allergies = normalizedNames.Count == 0
            ? new List<Allergy>()
            : await _db.Allergies
                .Where(a => normalizedNames.Contains(a.Name.ToLower()))
                .ToListAsync();

        if (allergies.Count != normalizedNames.Count)
        {
            var found = allergies.Select(a => a.Name.ToLower()).ToHashSet();
            var missing = normalizedNames.Where(name => !found.Contains(name)).ToList();
            return BadRequest400("存在未定义的过敏名称", missing);
        }

        var existing = await _db.UserAllergies
            .Where(ua => ua.UserId == guid)
            .ToListAsync();

        var desiredIds = allergies.Select(a => a.Id).ToHashSet();
        var existingIds = existing.Select(ua => ua.AllergyId).ToHashSet();

        var toRemove = existing.Where(ua => !desiredIds.Contains(ua.AllergyId)).ToList();
        var toAdd = desiredIds
            .Where(idValue => !existingIds.Contains(idValue))
            .Select(idValue => new UserAllergy
            {
                UserId = guid,
                AllergyId = idValue,
                CreatedAt = DateTime.UtcNow
            })
            .ToList();

        if (toRemove.Count > 0)
        {
            _db.UserAllergies.RemoveRange(toRemove);
        }

        if (toAdd.Count > 0)
        {
            await _db.UserAllergies.AddRangeAsync(toAdd);
        }

        user.UpdatedAt = DateTime.UtcNow;
        await _db.SaveChangesAsync();

        var response = new UserAllergiesResponse
        {
            UserId = id,
            Names = allergies.Select(a => a.Name).OrderBy(name => name).ToList()
        };

        return Ok200(response, "更新过敏清单成功");
    }
}
