using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using Overcooked.API.Data;
using Overcooked.API.Repository;
using Overcooked.API.Services;
using Overcooked.API.Middleware;
using Overcooked.API.Filters;
using FluentValidation;
using System.Text;
using System.Text.Json;
using Npgsql.EntityFrameworkCore.PostgreSQL;

var builder = WebApplication.CreateBuilder(args);

if (builder.Environment.IsDevelopment() && string.IsNullOrWhiteSpace(builder.Configuration["GEMINI_API_KEY"]))
{
    var googleKeyFile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
        ".config", "portfolio", "gemini.key");
    if (File.Exists(googleKeyFile)) builder.Configuration["GEMINI_API_KEY"] = File.ReadAllText(googleKeyFile).Trim();
}

// Local development only. Never include provider credentials in client builds.
if (builder.Environment.IsDevelopment() && string.IsNullOrWhiteSpace(builder.Configuration["OPENCODE_API_KEY"]))
{
    var keyFile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
        ".config", "portfolio", "larder.key");
    if (File.Exists(keyFile)) builder.Configuration["OPENCODE_API_KEY"] = File.ReadAllText(keyFile).Trim();
}


// Add services to the container
builder.Services.AddControllers(options =>
{
    // 添加全局验证过滤器
    options.Filters.Add<ValidationFilter>();
})
.AddJsonOptions(options =>
{
    // 配置 JSON 序列化为 camelCase，与前端保持一致
    options.JsonSerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase;
    options.JsonSerializerOptions.WriteIndented = builder.Environment.IsDevelopment(); // 开发环境便于调试
});

builder.Services.AddEndpointsApiExplorer();
builder.Services.AddSwaggerGen(c =>
{
    c.SwaggerDoc("v1", new() { Title = "Overcooked API", Version = "v1" });
});

// JWT Authentication
var jwtIssuer = builder.Configuration["Jwt:Issuer"]
    ?? builder.Configuration["CLERK_JWT_ISSUER"]
    ?? builder.Configuration["CLERK_ISSUER"];
var jwtAudience = builder.Configuration["Jwt:Audience"]
    ?? builder.Configuration["CLERK_JWT_AUDIENCE"]
    ?? builder.Configuration["CLERK_AUDIENCE"];
var jwtKey = builder.Configuration["Jwt:Key"];
var jwtEnabled = !string.IsNullOrWhiteSpace(jwtIssuer) && !string.IsNullOrWhiteSpace(jwtKey);

if (!builder.Environment.IsDevelopment() && (!jwtEnabled || jwtKey!.Length < 32 ||
    string.IsNullOrWhiteSpace(jwtAudience) || string.IsNullOrWhiteSpace(builder.Configuration.GetConnectionString("DefaultConnection")) ||
    !Uri.TryCreate(builder.Configuration["Demo:Origin"], UriKind.Absolute, out var site) || site.Scheme != "https"))
    throw new InvalidOperationException("Set JWT issuer, audience, strong key, PostgreSQL and HTTPS origin.");

if (jwtEnabled)
{
    var signingKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtKey!));
    builder.Services
        .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
        .AddJwtBearer(options =>
        {
            options.TokenValidationParameters = new TokenValidationParameters
            {
                ValidateIssuer = true,
                ValidIssuer = jwtIssuer,
                ValidateAudience = !string.IsNullOrWhiteSpace(jwtAudience),
                ValidAudience = jwtAudience,
                ValidateLifetime = true,
                IssuerSigningKey = signingKey,
                ClockSkew = TimeSpan.FromMinutes(2),
            };
            options.RequireHttpsMetadata = !builder.Environment.IsDevelopment();
            options.IncludeErrorDetails = builder.Environment.IsDevelopment();
            options.Events = new JwtBearerEvents
            {
                OnAuthenticationFailed = context =>
                {
                    context.HttpContext.RequestServices
                        .GetRequiredService<ILoggerFactory>()
                        .CreateLogger("Jwt")
                        .LogWarning(context.Exception, "JWT authentication failed. Path={Path}", context.HttpContext.Request.Path);
                    return Task.CompletedTask;
                },
            };
        });
}

builder.Services.AddAuthorization();

// Database
builder.Services.AddDbContext<ApplicationDbContext>(options =>
    options.UseNpgsql(builder.Configuration.GetConnectionString("DefaultConnection")));

// Repositories - 使用数据库Repository
// 注意：改为 Scoped，因为 DbContext 是 Scoped 生命周期
builder.Services.AddScoped<IRecipeRepository, RecipeRepository>();

// Services - 直接注册具体类
builder.Services.AddScoped<RecipeService>();
builder.Services.AddScoped<IngredientNormalizationService>();

// HttpClient for external API calls
builder.Services.AddHttpClient("model-stream");
builder.Services.AddSingleton<Showcase.ModelStream>();
builder.Services.AddHttpClient<RecipeService>(client =>
{
    client.Timeout = TimeSpan.FromSeconds(12);
    client.MaxResponseContentBufferSize = 3 * 1024 * 1024;
}).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler {
    AllowAutoRedirect = false, UseCookies = false
});

// FluentValidation - 自动扫描并注册所有验证器
builder.Services.AddValidatorsFromAssemblyContaining<Program>();

// CORS
builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowAll", policy =>
    {
        if (builder.Environment.IsDevelopment()) policy.AllowAnyOrigin();
        else policy.WithOrigins(builder.Configuration["Demo:Origin"]!);
        policy.AllowAnyMethod()
            .AllowAnyHeader();
    });
});

var app = builder.Build();
if (!app.Environment.IsDevelopment() && app.Configuration["TrustedProxy"] is string proxy)
{
    var options = new ForwardedHeadersOptions
    {
        ForwardedHeaders = Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedFor |
            Microsoft.AspNetCore.HttpOverrides.ForwardedHeaders.XForwardedProto,
        ForwardLimit = 1
    };
    options.KnownProxies.Add(System.Net.IPAddress.Parse(proxy));
    app.UseForwardedHeaders(options);
}
app.MapGet("/api/guest-session", () => Results.NoContent());
app.MapGet("/healthz", () => Results.Ok(new {status="ok"}));
if (app.Environment.IsDevelopment() && app.Configuration.GetValue<bool>("Larder:Preview"))
    await LocalPreview.ConfigureAsync(app);
else
{
    if (app.Configuration.GetValue<bool>("Larder:SeedCatalogue"))
        await LocalPreview.SeedAsync(app, "catalogue.json");
    KitchenDemo.Map(app);
}

// Configure the HTTP request pipeline
// Swagger 应该在 HTTPS 重定向之前注册，以便在开发环境中正常工作
if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI(c =>
    {
        c.SwaggerEndpoint("/swagger/v1/swagger.json", "Overcooked API v1");
        c.RoutePrefix = "swagger";
    });
}

// 中间件注册顺序很重要
app.UseHttpsRedirection();
app.UseCors("AllowAll");

// 自定义中间件
app.UseMiddleware<RequestLoggingMiddleware>();
app.UseMiddleware<ExceptionHandlingMiddleware>();

if (jwtEnabled)
{
    app.UseAuthentication();
}
app.UseAuthorization();
if (!app.Environment.IsDevelopment()) app.Use(VisitorSession.Handle);
app.MapControllers();

if (!jwtEnabled)
{
    app.Logger.LogWarning("JWT authentication disabled (issuer not configured). Anonymous requests will use default user.");
}
else
{
    app.Logger.LogInformation("JWT authentication enabled. Issuer={Issuer} Audience={Audience}", jwtIssuer, jwtAudience);
}

app.Run();
