namespace Overcooked.API.Models;

public class CookingLog
{
    public const string DemoNote = "Demo cooking history";
    public Guid Id { get; set; } = Guid.NewGuid();
    public required Guid UserId { get; set; }
    public required Guid RecipeId { get; set; }
    public int CookCount { get; set; } = 1;
    public DateTime CookedAt { get; set; } = DateTime.UtcNow;
    public string? Notes { get; set; }

    public virtual User User { get; set; } = null!;
    public virtual Recipe Recipe { get; set; } = null!;
}
