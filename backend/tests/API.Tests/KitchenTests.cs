using Microsoft.EntityFrameworkCore;
using Overcooked.API.Data;
using Overcooked.API.Models;
using Xunit;

public class KitchenTests
{
    private static ApplicationDbContext Kitchen()
    {
        var db = new ApplicationDbContext(new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
        foreach (var n in new[] {44,116,42,49,54,414,200,104,271,17300,28814,29879,542,314,155,278,167,198,192,153})
            db.Recipes.Add(new Recipe { Id=Guid.Parse($"00000000-0000-4000-8000-{n:D12}"),Title=$"Dish {n}" });
        foreach (var name in new[]{"chicken","milk","butter","eggs","onion","celery","button mushrooms","fresh blueberries","cabbage","parsley"})
            db.Ingredients.Add(new Ingredient {Name=name});
        db.SaveChanges();
        return db;
    }

    [Fact]
    public async Task GuestsHaveIndependentLists()
    {
        using var db=Kitchen();
        var a=Guid.NewGuid();
        var b=Guid.NewGuid();
        await LocalPreview.FillKitchen(db,a);
        await db.SaveChangesAsync();
        db.ShoppingItems.First(x=>!x.IsPurchased).IsPurchased=true;
        await LocalPreview.FillKitchen(db,b);
        await db.SaveChangesAsync();
        Assert.Equal(5,db.ShoppingItems.Count(i=>i.UserId==a && i.IsPurchased));
        Assert.Equal(4,db.ShoppingItems.Count(i=>i.UserId==b && i.IsPurchased));
        Assert.Equal(10,db.ShoppingItems.Count(i=>i.UserId==a));
        Assert.Equal(60,db.ScheduledRecipes.Count(i=>i.UserId==b));
        Assert.Equal(3,db.CookingLogs.Count(i=>i.UserId==b));
        Assert.Equal(4,db.UserFavorites.Count(i=>i.UserId==b));
    }

    [Fact]
    public async Task ExistingChangesArePreserved()
    {
        using var db=Kitchen();
        var id=Guid.NewGuid();
        await LocalPreview.FillKitchen(db,id);
        await db.SaveChangesAsync();
        db.ScheduledRecipes.Remove(db.ScheduledRecipes.First());
        db.ShoppingItems.Remove(db.ShoppingItems.First());
        await db.SaveChangesAsync();
        await LocalPreview.FillKitchen(db,id);
        await db.SaveChangesAsync();
        Assert.Equal(9,db.ShoppingItems.Count());
        Assert.Equal(59, db.ScheduledRecipes.Count());
        Assert.Equal(4,db.UserFavorites.Count());
    }

    [Theory]
    [InlineData(2026, 9, 27)]
    [InlineData(2026, 4, 5)]
    [InlineData(2026, 12, 28)]
    public async Task PlanCoversFiveWeeksAcrossClockChanges(int year, int month, int day)
    {
        using var db = Kitchen();
        var zone = TimeZoneInfo.FindSystemTimeZoneById("Pacific/Auckland");
        var date = new DateTime(year, month, day);
        var now = TimeZoneInfo.ConvertTimeToUtc(date.AddHours(1), zone);
        await LocalPreview.FillKitchen(db, Guid.NewGuid(), now);
        await db.SaveChangesAsync();
        var slots = db.ScheduledRecipes.AsEnumerable()
            .Select(m => TimeZoneInfo.ConvertTimeFromUtc(m.ScheduledAt, zone)).ToArray();
        var monday = date.AddDays(-(((int)date.DayOfWeek + 6) % 7));
        for (int i = -14; i < 21; i++)
            Assert.Contains(monday.AddDays(i).AddHours(18).AddMinutes(30), slots);
        Assert.Equal(slots.Length, slots.Distinct().Count());
        Assert.Equal(3, db.CookingLogs.Count());
        Assert.All(db.CookingLogs, log => Assert.True(log.CookedAt < now));
    }

    [Fact]
    public async Task ReturningGuestGetsOnlyNewWeeksEvenAfterClearingOne()
    {
        using var db = Kitchen();
        var guest = Guid.NewGuid();
        var now = new DateTime(2026, 12, 22, 0, 0, 0, DateTimeKind.Utc);
        await LocalPreview.FillKitchen(db, guest, now);
        await db.SaveChangesAsync();
        db.ScheduledRecipes.RemoveRange(db.ScheduledRecipes.OrderBy(r => r.ScheduledAt).Skip(24).Take(12).ToList());
        db.ShoppingItems.RemoveRange(db.ShoppingItems);
        db.UserFavorites.RemoveRange(db.UserFavorites);
        await db.SaveChangesAsync();
        var kept = db.ScheduledRecipes.Select(r => r.Id).ToArray();
        await LocalPreview.ExtendPlan(db, guest, now.AddDays(7));
        await db.SaveChangesAsync();
        await LocalPreview.ExtendPlan(db, guest, now.AddDays(8));
        await db.SaveChangesAsync();
        Assert.Equal(60, db.ScheduledRecipes.Count());
        Assert.All(kept, id => Assert.NotNull(db.ScheduledRecipes.Find(id)));
        Assert.Empty(db.ShoppingItems);
        Assert.Empty(db.UserFavorites);
        Assert.Equal(3, db.CookingLogs.Count());
        await LocalPreview.ExtendPlan(db, guest, now.AddMonths(6));
        await db.SaveChangesAsync();
        Assert.Equal(120, db.ScheduledRecipes.Count());
    }

    [Fact]
    public async Task PreviousGuestKeepsAHandPlannedWeek()
    {
        using var db = Kitchen();
        var guest = Guid.NewGuid();
        var now = new DateTime(2026, 12, 22, 0, 0, 0, DateTimeKind.Utc);
        var own = new ScheduledRecipe { UserId = guest, RecipeId = db.Recipes.First().Id, ScheduledAt = now };
        db.ScheduledRecipes.Add(own);
        await db.SaveChangesAsync();
        await LocalPreview.ExtendPlan(db, guest, now);
        await db.SaveChangesAsync();
        Assert.Equal(49, db.ScheduledRecipes.Count());
        Assert.Equal(now, db.ScheduledRecipes.Find(own.Id)!.ScheduledAt);
    }
}
