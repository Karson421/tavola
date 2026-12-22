using Microsoft.EntityFrameworkCore;
using Overcooked.API.Data;
using Overcooked.API.Models;
using System.Text.Json;

[assembly: System.Runtime.CompilerServices.InternalsVisibleTo("Overcooked.API.Tests")]

internal static class LocalPreview
{
    public static async Task ConfigureAsync(WebApplication app)
    {
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        if (db.Database.GetDbConnection().Database != "larder_preview")
            throw new InvalidOperationException("Preview requires a dedicated database.");
        await SeedAsync(app, ".preview-recipes.json");
        KitchenDemo.Map(app, preview: true);
    }

    internal static async Task SeedAsync(WebApplication app, string file)
    {
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ApplicationDbContext>();
        await db.Database.EnsureCreatedAsync();
        var guest = Guid.Parse("11111111-1111-1111-1111-111111111111");
        if (app.Environment.IsDevelopment() && !await db.Users.AnyAsync(user => user.Id == guest))
        {
            db.Users.Add(new User { Id = guest, Name = "Preview", Email = "demo@example.com" });
            await db.SaveChangesAsync();
        }
        using var catalogue = JsonDocument.Parse(await File.ReadAllTextAsync(file));
        var existing = (await db.Recipes.Select(r => r.Id).ToListAsync()).ToHashSet();
        var ingredients = await db.Ingredients.ToDictionaryAsync(i => i.Name);
        foreach (var entry in catalogue.RootElement.EnumerateArray())
        {
            var id = Guid.Parse("00000000-0000-4000-8000-" + entry.GetProperty("id").GetString()!.PadLeft(12, '0'));
            if (existing.Contains(id)) continue;
            var recipe = new Recipe {
                Id = id, Title = entry.GetProperty("title").GetString()!,
                TotalTime = entry.GetProperty("prepTime").GetInt32() + entry.GetProperty("cookTime").GetInt32(),
                Difficulty = entry.GetProperty("difficulty").GetInt32(),
                TotalCalories = entry.GetProperty("calories").GetDecimal()
            };
            foreach (var step in entry.GetProperty("steps").EnumerateArray())
                recipe.Steps.Add(new RecipeStep { RecipeId = id, StepNumber = recipe.Steps.Count + 1, Description = step.GetString() });
            foreach (var row in entry.GetProperty("ingredients").EnumerateArray())
            {
                var name = row.GetProperty("name").GetString()!;
                if (!ingredients.TryGetValue(name, out var ingredient))
                {
                    ingredient = new Ingredient { Name = name };
                    ingredients.Add(name, ingredient);
                    db.Ingredients.Add(ingredient);
                }
                recipe.RecipeIngredients.Add(new RecipeIngredient { RecipeId = id, IngredientId = ingredient.Id,
                    Quantity = row.GetProperty("quantity").GetDecimal(), Unit = row.GetProperty("unit").GetString() });
            }
            db.Recipes.Add(recipe);
        }
        await db.SaveChangesAsync();
        // EnsureCreated does not add new tables to an existing showcase database.
        await db.Database.ExecuteSqlRawAsync("""
            CREATE TABLE IF NOT EXISTS "DemoPlans" (
                "UserId" uuid PRIMARY KEY REFERENCES "Users"("Id") ON DELETE CASCADE,
                "LastMonday" date NOT NULL);
            """);
        if (app.Environment.IsDevelopment())
        {
            await db.Database.ExecuteSqlRawAsync("CREATE TABLE IF NOT EXISTS demo_versions (version text PRIMARY KEY)");
            await using var transaction = await db.Database.BeginTransactionAsync();
            if (await db.Database.ExecuteSqlRawAsync("INSERT INTO demo_versions VALUES ('kitchen-v1') ON CONFLICT DO NOTHING") == 1)
            {
                await FillKitchen(db, guest);
                await db.SaveChangesAsync();
            }
            else
            {
                await ExtendPlan(db, guest);
                await db.SaveChangesAsync();
            }
            await transaction.CommitAsync();
        }
        // The normalisation endpoints use SQL tables outside the EF model.
        await db.Database.ExecuteSqlRawAsync("""
            CREATE EXTENSION IF NOT EXISTS pg_trgm;
            DO $setup$
            BEGIN
              IF to_regprocedure('normalize_ingredient_key(text)') IS NULL THEN
                CREATE FUNCTION normalize_ingredient_key(text) RETURNS text
                LANGUAGE SQL IMMUTABLE STRICT AS 'SELECT lower(trim($1))';
              END IF;
            END $setup$;
            CREATE TABLE IF NOT EXISTS standardingredients (
              id serial PRIMARY KEY, name text NOT NULL, normalizedkey text UNIQUE NOT NULL,
              frequency integer NOT NULL DEFAULT 1, variantcount integer NOT NULL DEFAULT 1);
            CREATE TABLE IF NOT EXISTS ingredientstandardmappings (
              ingredientid uuid PRIMARY KEY REFERENCES "Ingredients"("Id") ON DELETE CASCADE,
              standardingredientid integer NOT NULL REFERENCES standardingredients(id));
            INSERT INTO standardingredients(name, normalizedkey)
              SELECT min("Name"),lower(trim("Name")) FROM "Ingredients"
              GROUP BY lower(trim("Name")) ON CONFLICT DO NOTHING;
            INSERT INTO ingredientstandardmappings(ingredientid,standardingredientid)
              SELECT i."Id", s.id FROM "Ingredients" i JOIN standardingredients s
              ON lower(trim(i."Name"))=s.normalizedkey ON CONFLICT DO NOTHING;
            """);
    }

    // Add to the same unit of work as a newly created visitor. Never reset
    // the visitor's changes on reload, including a deliberately empty list.
    internal static async Task FillKitchen(ApplicationDbContext db, Guid guest, DateTime? utcNow = null)
    {
        var ingredients = await db.Ingredients.ToDictionaryAsync(i => i.Name, i => i.Id);
        (string name, decimal qty, string unit, bool bought)[] basket = [
            ("chicken",450,"g",false), ("button mushrooms",150,"g",false),
            ("milk",475,"ml",true), ("butter",125,"g",true),
            ("fresh blueberries",200,"g",false), ("eggs",6,"pcs",true),
            ("celery",1,"bunch",false), ("cabbage",1,"pc",false),
            ("onion",2,"pcs",true), ("parsley",1,"bunch",false)
        ];
        if (!await db.ShoppingItems.AnyAsync(i=>i.UserId==guest))
            foreach (var item in basket)
                if (ingredients.TryGetValue(item.name, out var ingredient))
                    db.ShoppingItems.Add(new ShoppingItem {UserId=guest, IngredientId=ingredient,
                        Quantity=item.qty, Unit=item.unit, IsPurchased=item.bought});

        await ExtendPlan(db, guest, utcNow, initial: true);
    }

    internal static async Task ExtendPlan(ApplicationDbContext db, Guid guest, DateTime? utcNow = null,
        bool initial = false)
    {
        var now = utcNow ?? DateTime.UtcNow;
        var zone = TimeZoneInfo.FindSystemTimeZoneById("Pacific/Auckland");
        var today = DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(now, zone));
        var monday = today.AddDays(-(((int)today.DayOfWeek + 6) % 7));
        var last = monday.AddDays(14);
        var plan = await db.DemoPlans.FindAsync(guest);
        if (plan != null && plan.LastMonday >= last) return;

        var first = monday.AddDays(-14);
        if (plan != null && plan.LastMonday >= first) first = plan.LastMonday.AddDays(7);
        static Guid RecipeId(int n) => Guid.Parse($"00000000-0000-4000-8000-{n:D12}");
        var available = (await db.Recipes.Where(r => r.UserId == null).Select(r => r.Id).ToListAsync()).ToHashSet();
        if (available.Count == 0) return;
        if (initial && !await db.UserFavorites.AnyAsync(i => i.UserId == guest))
            foreach (var id in new[] { 44, 116, 49, 54 }.Select(RecipeId).Where(available.Contains))
                db.UserFavorites.Add(new UserFavorite { UserId = guest, RecipeId = id });

        DateTime Slot(DateOnly date, int hour, int minute = 0) =>
            TimeZoneInfo.ConvertTimeToUtc(date.ToDateTime(new TimeOnly(hour, minute)), zone);
        var start = Slot(first, 0);
        var end = Slot(last.AddDays(7), 0);
        var existing = await db.ScheduledRecipes.Where(m => m.UserId == guest &&
            m.ScheduledAt >= start && m.ScheduledAt < end).Select(m => m.ScheduledAt).ToListAsync();
        // Leave any week with an existing plan alone, including plans made before this feature.
        var occupied = existing.Select(t => DateOnly.FromDateTime(TimeZoneInfo.ConvertTimeFromUtc(t, zone)))
            .Select(d => (d.DayNumber - first.DayNumber) / 7).ToHashSet();

        var dinners = new[] { 44, 414, 200, 104, 271, 49, 17300, 28814, 29879, 542 };
        var lunches = new[] { 42, 314, 155, 278, 167, 198 };
        var breakfasts = new[] { 116, 192, 153 };
        var history = new List<ScheduledRecipe>();
        int sequence = 0;
        for (var day = first; day < last.AddDays(7); day = day.AddDays(1))
        {
            int ordinal = day.DayNumber;
            if (occupied.Contains((ordinal - first.DayNumber) / 7)) continue;
            void AddMeal(int hour, int[] menu, int fallback)
            {
                var id = RecipeId(menu[ordinal % menu.Length]);
                if (!available.Contains(id)) id = RecipeId(fallback);
                if (!available.Contains(id)) return;
                var when = Slot(day, hour, 30);
                var meal = new ScheduledRecipe {
                    UserId = guest, RecipeId = id, ScheduledAt = when,
                    CreatedAt = when < now ? when.AddDays(-1) : now.AddMilliseconds(-(++sequence))
                };
                db.ScheduledRecipes.Add(meal);
                if (when < now) history.Add(meal);
            }
            if (day.DayOfWeek is DayOfWeek.Monday or DayOfWeek.Saturday) AddMeal(8, breakfasts, 116);
            if (day.DayOfWeek is DayOfWeek.Tuesday or DayOfWeek.Thursday or DayOfWeek.Sunday) AddMeal(12, lunches, 42);
            AddMeal(18, dinners, 44);
        }
        if (plan == null) db.DemoPlans.Add(new DemoPlan { UserId = guest, LastMonday = last });
        else plan.LastMonday = last;
        if (initial && !await db.CookingLogs.AnyAsync(i => i.UserId == guest))
            foreach (var meal in history.OrderByDescending(m => m.ScheduledAt).DistinctBy(m => m.RecipeId).Take(3))
                db.CookingLogs.Add(new CookingLog {
                    UserId = guest, RecipeId = meal.RecipeId, CookedAt = meal.ScheduledAt,
                    Notes = CookingLog.DemoNote
                });
    }
}
