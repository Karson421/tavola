using Microsoft.EntityFrameworkCore;
using Overcooked.API.Models;

namespace Overcooked.API.Data;

public class ApplicationDbContext : DbContext
{
    public ApplicationDbContext(DbContextOptions<ApplicationDbContext> options) : base(options)
    {
    }

    public DbSet<DemoPlan> DemoPlans => Set<DemoPlan>();
    public DbSet<User> Users => Set<User>();
    public DbSet<Recipe> Recipes => Set<Recipe>();
    public DbSet<UserFavorite> UserFavorites => Set<UserFavorite>();
    public DbSet<Ingredient> Ingredients => Set<Ingredient>();
    public DbSet<RecipeIngredient> RecipeIngredients => Set<RecipeIngredient>();
    public DbSet<RecipeStep> RecipeSteps => Set<RecipeStep>();
    public DbSet<ScheduledRecipe> ScheduledRecipes => Set<ScheduledRecipe>();
    public DbSet<ShoppingItem> ShoppingItems => Set<ShoppingItem>();
    public DbSet<DietaryPreference> DietaryPreferences => Set<DietaryPreference>();
    public DbSet<Allergy> Allergies => Set<Allergy>();
    public DbSet<PreferenceExcludedName> PreferenceExcludedNames => Set<PreferenceExcludedName>();
    public DbSet<AllergyExcludedName> AllergyExcludedNames => Set<AllergyExcludedName>();
    public DbSet<DietaryWhitelist> DietaryWhitelists => Set<DietaryWhitelist>();
    public DbSet<UserDietaryPreference> UserDietaryPreferences => Set<UserDietaryPreference>();
    public DbSet<UserAllergy> UserAllergies => Set<UserAllergy>();
    public DbSet<RecipeRecommendationSent> RecipeRecommendationsSent => Set<RecipeRecommendationSent>();
    public DbSet<QuickRecipeRecommendationSent> QuickRecipeRecommendationsSent => Set<QuickRecipeRecommendationSent>();
    public DbSet<EditorRecommendation> EditorRecommendations => Set<EditorRecommendation>();
    public DbSet<EditorViewedRecipe> EditorViewedRecipes => Set<EditorViewedRecipe>();
    public DbSet<CookingLog> CookingLogs => Set<CookingLog>();
    public DbSet<RecipeView> RecipeViews => Set<RecipeView>();
    public DbSet<ImportedRecipe> ImportedRecipes => Set<ImportedRecipe>();
    public DbSet<ImportedRecipeIngredient> ImportedRecipeIngredients => Set<ImportedRecipeIngredient>();
    public DbSet<ImportedRecipeStep> ImportedRecipeSteps => Set<ImportedRecipeStep>();

    // Translation tables
    public DbSet<RecipeTranslation> RecipeTranslations => Set<RecipeTranslation>();
    public DbSet<RecipeStepTranslation> RecipeStepTranslations => Set<RecipeStepTranslation>();
    public DbSet<IngredientTranslation> IngredientTranslations => Set<IngredientTranslation>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        // User
        modelBuilder.Entity<User>(entity =>
        {
            entity.ToTable("Users");
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => e.Email).IsUnique();
            entity.HasIndex(e => e.GoogleIdentifier);
            // Admin flag default
            entity.Property(e => e.IsAdmin).HasDefaultValue(false);
        });

        // Recipe
        modelBuilder.Entity<Recipe>(entity =>
        {
            entity.ToTable("Recipes");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Difficulty).HasDefaultValue(3);
            entity.HasOne(e => e.User)
                .WithMany(u => u.Recipes)
                .HasForeignKey(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // UserFavorite
        modelBuilder.Entity<UserFavorite>(entity =>
        {
            entity.ToTable("UserFavorites");
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => new { e.UserId, e.RecipeId }).IsUnique();
            entity.HasOne(e => e.User)
                .WithMany(u => u.UserFavorites)
                .HasForeignKey(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.Recipe)
                .WithMany(r => r.UserFavorites)
                .HasForeignKey(e => e.RecipeId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // Ingredient
        modelBuilder.Entity<Ingredient>(entity =>
        {
            entity.ToTable("Ingredients");
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => e.Name);
        });

        // RecipeIngredient
        modelBuilder.Entity<RecipeIngredient>(entity =>
        {
            entity.ToTable("RecipeIngredients");
            entity.HasKey(e => e.Id);
            entity.HasOne(e => e.Recipe)
                .WithMany(r => r.RecipeIngredients)
                .HasForeignKey(e => e.RecipeId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.Ingredient)
                .WithMany(i => i.RecipeIngredients)
                .HasForeignKey(e => e.IngredientId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // RecipeStep
        modelBuilder.Entity<RecipeStep>(entity =>
        {
            entity.ToTable("RecipeSteps");
            entity.HasKey(e => e.Id);
            entity.HasOne(e => e.Recipe)
                .WithMany(r => r.Steps)
                .HasForeignKey(e => e.RecipeId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<DemoPlan>(entity =>
        {
            entity.ToTable("DemoPlans");
            entity.HasKey(e => e.UserId);
            entity.HasOne<User>().WithOne().HasForeignKey<DemoPlan>(e => e.UserId).OnDelete(DeleteBehavior.Cascade);
        });

        // ScheduledRecipe
        modelBuilder.Entity<ScheduledRecipe>(entity =>
        {
            entity.ToTable("ScheduledRecipes");
            entity.HasKey(e => e.Id);
            entity.HasOne(e => e.User)
                .WithMany(u => u.ScheduledRecipes)
                .HasForeignKey(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.Recipe)
                .WithMany(r => r.ScheduledRecipes)
                .HasForeignKey(e => e.RecipeId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // ShoppingItem
        modelBuilder.Entity<ShoppingItem>(entity =>
        {
            entity.ToTable("ShoppingItems");
            entity.HasKey(e => e.Id);
            entity.HasOne(e => e.User)
                .WithMany(u => u.ShoppingItems)
                .HasForeignKey(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.Ingredient)
                .WithMany(i => i.ShoppingItems)
                .HasForeignKey(e => e.IngredientId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // DietaryPreference
        modelBuilder.Entity<DietaryPreference>(entity =>
        {
            entity.ToTable("DietaryPreferences");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).ValueGeneratedOnAdd();
            entity.Property(e => e.Name).IsRequired();
            entity.HasIndex(e => e.Name).IsUnique();
        });

        // Allergy
        modelBuilder.Entity<Allergy>(entity =>
        {
            entity.ToTable("Allergies");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).ValueGeneratedOnAdd();
            entity.Property(e => e.Name).IsRequired();
            entity.HasIndex(e => e.Name).IsUnique();
        });

        // PreferenceExcludedName
        modelBuilder.Entity<PreferenceExcludedName>(entity =>
        {
            entity.ToTable("PreferenceExcludedNames");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.PreferenceName).IsRequired();
            entity.Property(e => e.ExcludedIngredient).IsRequired();
            entity.HasIndex(e => new { e.PreferenceName, e.ExcludedIngredient }).IsUnique();
            entity.HasOne(e => e.Preference)
                .WithMany(p => p.ExcludedNames)
                .HasForeignKey(e => e.PreferenceName)
                .HasPrincipalKey(e => e.Name)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // AllergyExcludedName
        modelBuilder.Entity<AllergyExcludedName>(entity =>
        {
            entity.ToTable("AllergyExcludedNames");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.AllergyName).IsRequired();
            entity.Property(e => e.ExcludedIngredient).IsRequired();
            entity.HasIndex(e => new { e.AllergyName, e.ExcludedIngredient }).IsUnique();
            entity.HasOne(e => e.Allergy)
                .WithMany(a => a.ExcludedNames)
                .HasForeignKey(e => e.AllergyName)
                .HasPrincipalKey(e => e.Name)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // DietaryWhitelist
        modelBuilder.Entity<DietaryWhitelist>(entity =>
        {
            entity.ToTable("DietaryWhitelists");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.PreferenceName).IsRequired();
            entity.Property(e => e.Name).IsRequired();
            entity.HasIndex(e => new { e.PreferenceName, e.Name }).IsUnique();
            entity.HasOne(e => e.Preference)
                .WithMany()
                .HasForeignKey(e => e.PreferenceName)
                .HasPrincipalKey(e => e.Name)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // UserDietaryPreference
        modelBuilder.Entity<UserDietaryPreference>(entity =>
        {
            entity.ToTable("UserDietaryPreferences");
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => new { e.UserId, e.DietaryPreferenceId }).IsUnique();
            entity.HasOne(e => e.User)
                .WithMany(u => u.UserDietaryPreferences)
                .HasForeignKey(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.DietaryPreference)
                .WithMany(p => p.UserDietaryPreferences)
                .HasForeignKey(e => e.DietaryPreferenceId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // UserAllergy
        modelBuilder.Entity<UserAllergy>(entity =>
        {
            entity.ToTable("UserAllergies");
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => new { e.UserId, e.AllergyId }).IsUnique();
            entity.HasOne(e => e.User)
                .WithMany(u => u.UserAllergies)
                .HasForeignKey(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.Allergy)
                .WithMany(a => a.UserAllergies)
                .HasForeignKey(e => e.AllergyId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // RecipeRecommendationSent
        modelBuilder.Entity<RecipeRecommendationSent>(entity =>
        {
            entity.ToTable("RecipeRecommendationsSent");
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => new { e.UserId, e.RecipeId }).IsUnique();
            entity.Property(e => e.SentAt).HasDefaultValueSql("now()");
            entity.HasOne(e => e.User)
                .WithMany(u => u.RecipeRecommendationsSent)
                .HasForeignKey(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.Recipe)
                .WithMany()
                .HasForeignKey(e => e.RecipeId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // QuickRecipeRecommendationSent
        modelBuilder.Entity<QuickRecipeRecommendationSent>(entity =>
        {
            entity.ToTable("QuickRecipeRecommendationsSent");
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => new { e.UserId, e.RecipeId }).IsUnique();
            entity.Property(e => e.SentAt).HasDefaultValueSql("now()");
            entity.HasOne(e => e.User)
                .WithMany(u => u.QuickRecipeRecommendationsSent)
                .HasForeignKey(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.Recipe)
                .WithMany()
                .HasForeignKey(e => e.RecipeId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // EditorRecommendation
        modelBuilder.Entity<EditorRecommendation>(entity =>
        {
            entity.ToTable("EditorRecommendations");
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => new { e.EditorId, e.RecipeId }).IsUnique();
            entity.Property(e => e.CreatedAt).HasDefaultValueSql("now()");
            entity.Property(e => e.UpdatedAt).HasDefaultValueSql("now()");
            entity.HasOne(e => e.Editor)
                .WithMany()
                .HasForeignKey(e => e.EditorId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.Recipe)
                .WithMany()
                .HasForeignKey(e => e.RecipeId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // EditorViewedRecipe
        modelBuilder.Entity<EditorViewedRecipe>(entity =>
        {
            entity.ToTable("EditorViewedRecipes");
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => new { e.EditorId, e.RecipeId }).IsUnique();
            entity.Property(e => e.CreatedAt).HasDefaultValueSql("now()");
            entity.Property(e => e.UpdatedAt).HasDefaultValueSql("now()");
            entity.HasOne(e => e.Editor)
                .WithMany()
                .HasForeignKey(e => e.EditorId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.Recipe)
                .WithMany()
                .HasForeignKey(e => e.RecipeId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // CookingLog
        modelBuilder.Entity<CookingLog>(entity =>
        {
            entity.ToTable("CookingLogs");
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => e.UserId);
            entity.HasIndex(e => e.RecipeId);
            entity.Property(e => e.CookCount).HasDefaultValue(1);
            entity.Property(e => e.CookedAt).HasDefaultValueSql("now()");
            entity.HasOne(e => e.User)
                .WithMany()
                .HasForeignKey(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.Recipe)
                .WithMany()
                .HasForeignKey(e => e.RecipeId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // RecipeView
        modelBuilder.Entity<RecipeView>(entity =>
        {
            entity.ToTable("RecipeViews");
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => new { e.UserId, e.RecipeId }).IsUnique();
            entity.HasIndex(e => new { e.UserId, e.ViewedAt });
            entity.Property(e => e.ViewCount).HasDefaultValue(1);
            entity.Property(e => e.ViewedAt).HasDefaultValueSql("now()");
            entity.HasOne(e => e.User)
                .WithMany()
                .HasForeignKey(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.Recipe)
                .WithMany()
                .HasForeignKey(e => e.RecipeId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // ImportedRecipe
        modelBuilder.Entity<ImportedRecipe>(entity =>
        {
            entity.ToTable("ImportedRecipes");
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => e.UserId);
            entity.HasIndex(e => e.SourceUrl);
            entity.HasIndex(e => e.IsPromoted);
            entity.HasIndex(e => e.IsVerified);
            entity.HasIndex(e => e.CreatedAt);
            entity.HasOne(e => e.User)
                .WithMany()
                .HasForeignKey(e => e.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // ImportedRecipeIngredient
        modelBuilder.Entity<ImportedRecipeIngredient>(entity =>
        {
            entity.ToTable("ImportedRecipeIngredients");
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => e.ImportedRecipeId);
            entity.HasIndex(e => e.IngredientId);
            entity.HasOne(e => e.ImportedRecipe)
                .WithMany(r => r.Ingredients)
                .HasForeignKey(e => e.ImportedRecipeId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.Ingredient)
                .WithMany()
                .HasForeignKey(e => e.IngredientId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // ImportedRecipeStep
        modelBuilder.Entity<ImportedRecipeStep>(entity =>
        {
            entity.ToTable("ImportedRecipeSteps");
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => e.ImportedRecipeId);
            entity.HasOne(e => e.ImportedRecipe)
                .WithMany(r => r.Steps)
                .HasForeignKey(e => e.ImportedRecipeId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // RecipeTranslation
        modelBuilder.Entity<RecipeTranslation>(entity =>
        {
            entity.ToTable("RecipeTranslations");
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => new { e.RecipeId, e.Locale }).IsUnique();
            entity.HasIndex(e => e.Locale);
            entity.HasOne(e => e.Recipe)
                .WithMany(r => r.Translations)
                .HasForeignKey(e => e.RecipeId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // RecipeStepTranslation
        modelBuilder.Entity<RecipeStepTranslation>(entity =>
        {
            entity.ToTable("RecipeStepTranslations");
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => new { e.RecipeStepId, e.Locale }).IsUnique();
            entity.HasIndex(e => e.Locale);
            entity.HasOne(e => e.RecipeStep)
                .WithMany(s => s.Translations)
                .HasForeignKey(e => e.RecipeStepId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // IngredientTranslation
        modelBuilder.Entity<IngredientTranslation>(entity =>
        {
            entity.ToTable("IngredientTranslations");
            entity.HasKey(e => e.Id);
            entity.HasIndex(e => new { e.IngredientId, e.Locale }).IsUnique();
            entity.HasIndex(e => e.Locale);
            entity.HasOne(e => e.Ingredient)
                .WithMany(i => i.Translations)
                .HasForeignKey(e => e.IngredientId)
                .OnDelete(DeleteBehavior.Cascade);
        });
    }
}
