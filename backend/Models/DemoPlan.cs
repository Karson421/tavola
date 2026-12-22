namespace Overcooked.API.Models;

// A cleared week is still a week we have already offered to this guest.
public class DemoPlan
{
    public Guid UserId { get; set; }
    public DateOnly LastMonday { get; set; }
}
