using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.DataProtection;
using Overcooked.API.Data;
using Overcooked.API.Models;
using System.Security.Claims;
using System.Security.Cryptography;

// Same-origin Web guests get private lists. Valid mobile bearer tokens take precedence.
internal static class VisitorSession
{
    public static async Task Handle(HttpContext ctx, RequestDelegate next)
    {
        var req = ctx.Request;
        if (req.Path.StartsWithSegments("/api/StandardIngredients") || !req.Path.StartsWithSegments("/api") || req.Path.StartsWithSegments("/api/auth") ||
            req.Path.StartsWithSegments("/api/preview") || req.Path.StartsWithSegments("/api/kitchen") ||
            HttpMethods.IsOptions(req.Method)) { await next(ctx); return; }
        var db = ctx.RequestServices.GetRequiredService<ApplicationDbContext>();
        if (ctx.User.Identity?.IsAuthenticated != true)
        {
            if (req.Headers.ContainsKey("Authorization")) {ctx.Response.StatusCode=401; return;}
            var protector = ctx.RequestServices.GetRequiredService<IDataProtectionProvider>()
                .CreateProtector("larder.web.guest.v1").ToTimeLimitedDataProtector();
            Guid guest = Guid.Empty;
            if (req.Cookies.TryGetValue("__Host-larder", out var cookie))
                try { Guid.TryParse(protector.Unprotect(cookie), out guest); }
                catch (CryptographicException) { /* expired session */ }
            if (guest == Guid.Empty || await db.Users.FindAsync(guest) is null)
            {
                guest = Guid.NewGuid();
                db.Users.Add(new User {Id=guest, Name="Demo", Email=$"{guest:N}@example.invalid"});
                if (ctx.RequestServices.GetRequiredService<IConfiguration>().GetValue<bool>("Larder:SeedCatalogue"))
                    await LocalPreview.FillKitchen(db,guest);
                await db.SaveChangesAsync(ctx.RequestAborted);
                var ttl = TimeSpan.FromDays(7);
                ctx.Response.Cookies.Append("__Host-larder", protector.Protect(guest.ToString(),ttl),
                    new CookieOptions {HttpOnly=true, Secure=true, SameSite=SameSiteMode.Lax, Path="/", MaxAge=ttl});
            }
            else if (req.Path == "/api/guest-session" &&
                ctx.RequestServices.GetRequiredService<IConfiguration>().GetValue<bool>("Larder:SeedCatalogue"))
            {
                // Serialize concurrent browser tabs before checking the last seeded week.
                await using var tx = await db.Database.BeginTransactionAsync(ctx.RequestAborted);
                await db.Database.ExecuteSqlInterpolatedAsync(
                    $"SELECT 1 FROM \"Users\" WHERE \"Id\" = {guest} FOR UPDATE", ctx.RequestAborted);
                await LocalPreview.ExtendPlan(db, guest);
                await db.SaveChangesAsync(ctx.RequestAborted);
                await tx.CommitAsync(ctx.RequestAborted);
            }
            ctx.User = new ClaimsPrincipal(new ClaimsIdentity(new[]{new Claim(ClaimTypes.NameIdentifier,guest.ToString())},"Guest"));
        }
        if (!Guid.TryParse(ctx.User.FindFirstValue(ClaimTypes.NameIdentifier),out var id))
        {ctx.Response.StatusCode=401; return;}
        if (req.Path.StartsWithSegments("/api/users",out var rest) &&
            !rest.StartsWithSegments("/"+id))
        {ctx.Response.StatusCode=403; return;}
        if (req.Path.StartsWithSegments("/api/recipes", out var recipe) &&
            (HttpMethods.IsPut(req.Method)||HttpMethods.IsDelete(req.Method)) &&
            Guid.TryParse(recipe.Value?.Trim('/'), out var recipeId) &&
            (await db.Recipes.FindAsync(recipeId))?.UserId != id)
        {ctx.Response.StatusCode=403; return;}
        await next(ctx);
    }
}
