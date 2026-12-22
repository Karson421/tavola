using System.Security.Claims;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Moq;
using Overcooked.API.Controllers;
using Overcooked.API.Data;
using Overcooked.API.Models;
using Overcooked.API.Repository;
using Overcooked.API.Services;
using Xunit;

public class SecurityRegressionTests
{
    private static ApplicationDbContext NewDb()
    {
        return new ApplicationDbContext(new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString()).Options);
    }

    private static RecipeRepository NewRepository(ApplicationDbContext db)
    {
        var config = new ConfigurationBuilder().Build();
        return new RecipeRepository(
            db,
            Mock.Of<ILogger<RecipeRepository>>(),
            new IngredientNormalizationService(),
            config);
    }

    private static T ControllerWithUser<T>(T controller, Guid userId) where T : ControllerBase
    {
        var identity = new ClaimsIdentity(new[] { new Claim(ClaimTypes.NameIdentifier, userId.ToString()) }, "Test");
        controller.ControllerContext = new ControllerContext
        {
            HttpContext = new DefaultHttpContext { User = new ClaimsPrincipal(identity) }
        };
        return controller;
    }

    [Fact]
    public async Task UserUpdateIgnoresAdminAndEmailFromBody()
    {
        using var db = NewDb();
        var userId = Guid.NewGuid();
        var existing = new User
        {
            Id = userId,
            Name = "Original",
            Email = "owner@example.com",
            GoogleIdentifier = "google-1",
            HeightCm = 160,
            WeightKg = 55,
            DailyCalorieTarget = 1800,
            IsAdmin = false
        };
        db.Users.Add(existing);
        await db.SaveChangesAsync();

        var controller = new UsersController(db, Mock.Of<ILogger<UsersController>>());
        var body = new User
        {
            Id = userId,
            Name = "Updated",
            Email = "attacker@example.com",
            GoogleIdentifier = "google-hijack",
            HeightCm = 175,
            WeightKg = 70,
            DailyCalorieTarget = 2100,
            IsAdmin = true
        };

        await controller.Update(userId.ToString(), body);

        var reloaded = await db.Users.AsNoTracking().FirstAsync(u => u.Id == userId);
        Assert.False(reloaded.IsAdmin);
        Assert.Equal("owner@example.com", reloaded.Email);
        Assert.Equal("google-1", reloaded.GoogleIdentifier);
        Assert.Equal("Updated", reloaded.Name);
        Assert.Equal(175, reloaded.HeightCm);
        Assert.Equal(70, reloaded.WeightKg);
        Assert.Equal(2100, reloaded.DailyCalorieTarget);
    }

    [Fact]
    public async Task CatalogueFeedsExcludeOtherUsersPrivateRecipes()
    {
        using var db = NewDb();
        var viewer = Guid.NewGuid();
        var owner = Guid.NewGuid();
        var publicRecipe = new Recipe { UserId = null, Title = "Public", TotalTime = 20 };
        var privateRecipe = new Recipe { UserId = owner, Title = "Private", TotalTime = 20 };
        db.Recipes.AddRange(publicRecipe, privateRecipe);
        db.CookingLogs.Add(new CookingLog
        {
            UserId = owner,
            RecipeId = privateRecipe.Id,
            CookedAt = DateTime.UtcNow
        });
        db.CookingLogs.Add(new CookingLog
        {
            UserId = viewer,
            RecipeId = publicRecipe.Id,
            CookedAt = DateTime.UtcNow
        });
        await db.SaveChangesAsync();

        var repo = NewRepository(db);

        var recommendations = (await repo.GetRecommendationsAsync(viewer, 20)).ToList();
        Assert.Equal(new[] { publicRecipe.Id }, recommendations.Select(r => r.Id).ToArray());

        var quick = (await repo.GetQuickRecipesAsync(viewer, 20)).ToList();
        Assert.Equal(new[] { publicRecipe.Id }, quick.Select(r => r.Id).ToArray());

        var popular = (await repo.GetPopularThisWeekAsync(viewer, 20)).ToList();
        Assert.Equal(new[] { publicRecipe.Id }, popular.Select(r => r.Id).ToArray());
    }

    [Fact]
    public async Task SampleCookingHistoryDoesNotInflatePopularity()
    {
        using var db = NewDb();
        var guest = Guid.NewGuid();
        var sample = new Recipe { Title = "Demo lunch" };
        var actual = new Recipe { Title = "Cooked dinner" };
        db.Recipes.AddRange(sample, actual);
        db.CookingLogs.AddRange(
            new CookingLog { UserId = guest, RecipeId = sample.Id, Notes = CookingLog.DemoNote },
            new CookingLog { UserId = Guid.NewGuid(), RecipeId = actual.Id });
        await db.SaveChangesAsync();
        var repo = NewRepository(db);
        Assert.Equal(sample.Id, Assert.Single(await repo.GetRecentlyCookedAsync(guest, 10)).Id);
        Assert.Equal(actual.Id, Assert.Single(await repo.GetPopularThisWeekAsync(guest, 10)).Id);
        await repo.AddOrUpdateCookingLogAsync(guest, sample.Id);
        await db.SaveChangesAsync();
        Assert.Null(db.CookingLogs.Single(l => l.UserId == guest).Notes);
        Assert.Contains(await repo.GetPopularThisWeekAsync(guest, 10), r => r.Id == sample.Id);
    }

    [Fact]
    public async Task PopularFallbackExcludesPrivateRecipesWhenNoLogs()
    {
        using var db = NewDb();
        var viewer = Guid.NewGuid();
        var owner = Guid.NewGuid();
        var publicRecipe = new Recipe { UserId = null, Title = "Public", TotalTime = 20 };
        var privateRecipe = new Recipe { UserId = owner, Title = "Private", TotalTime = 20 };
        db.Recipes.AddRange(publicRecipe, privateRecipe);
        await db.SaveChangesAsync();

        var repo = NewRepository(db);
        var popular = (await repo.GetPopularThisWeekAsync(viewer, 20)).ToList();

        Assert.Equal(new[] { publicRecipe.Id }, popular.Select(r => r.Id).ToArray());
    }

    [Fact]
    public async Task RecipesGetByIdHidesAnotherUsersPrivateRecipe()
    {
        using var db = NewDb();
        var viewer = Guid.NewGuid();
        var owner = Guid.NewGuid();
        var privateRecipe = new Recipe { UserId = owner, Title = "Secret" };
        var publicRecipe = new Recipe { UserId = null, Title = "Public" };
        db.Recipes.AddRange(privateRecipe, publicRecipe);
        await db.SaveChangesAsync();

        RecipesController NewController() => new RecipesController(
            new RecipeService(
                Mock.Of<ILogger<RecipeService>>(),
                new HttpClient(),
                Mock.Of<IRecipeRepository>(),
                db),
            Mock.Of<IRecipeRepository>(),
            db,
            Mock.Of<ILogger<RecipesController>>());

        var viewerController = ControllerWithUser(NewController(), viewer);
        var hidden = await viewerController.GetById(privateRecipe.Id.ToString());
        Assert.Equal(404, (hidden as ObjectResult)?.StatusCode);

        var visible = await viewerController.GetById(publicRecipe.Id.ToString());
        Assert.Equal(200, (visible as ObjectResult)?.StatusCode);

        var ownerController = ControllerWithUser(NewController(), owner);
        var owned = await ownerController.GetById(privateRecipe.Id.ToString());
        Assert.Equal(200, (owned as ObjectResult)?.StatusCode);
    }

    [Fact]
    public async Task ToggleFavoriteRejectsAnotherUsersPrivateRecipe()
    {
        using var db = NewDb();
        var viewer = Guid.NewGuid();
        var owner = Guid.NewGuid();
        var privateRecipe = new Recipe { UserId = owner, Title = "Secret" };
        db.Recipes.Add(privateRecipe);
        await db.SaveChangesAsync();

        var service = new RecipeService(
            Mock.Of<ILogger<RecipeService>>(),
            new HttpClient(),
            Mock.Of<IRecipeRepository>(),
            db);
        var controller = ControllerWithUser(
            new FavoritesController(db, service, Mock.Of<ILogger<FavoritesController>>()),
            viewer);

        var result = await controller.ToggleFavorite(new Overcooked.API.Dtos.Requests.ToggleFavoriteRequest
        {
            RecipeId = privateRecipe.Id.ToString()
        });

        Assert.Equal(404, (result as ObjectResult)?.StatusCode);
        Assert.False(db.UserFavorites.Any(f => f.RecipeId == privateRecipe.Id));
    }
}
