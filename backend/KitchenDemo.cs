using System.Text.Json;
using System.Security.Cryptography;
using System.Text;

internal static class KitchenDemo
{
    const string Prompt = """
You are a helpful cooking assistant in the Tavöla app. You help users with:
- Recipe suggestions based on ingredients, cravings, or dietary preferences
- Cooking tips and techniques
- Ingredient substitutions
- Meal planning ideas
- Food pairing recommendations
- Adding ingredients to grocery/shopping list

When suggesting recipes, respond ONLY with a JSON block, no text before or after:
```json
{
  "message": "",
  "recipes": [
    {
      "title": "Recipe Name",
      "difficulty": 2,
      "prepTime": 15,
      "cookTime": 30,
      "calories": 450,
      "ingredients": [
        {"name": "ingredient1", "quantity": 2, "unit": "cups"},
        {"name": "ingredient2", "quantity": 1, "unit": "tbsp"}
      ],
      "steps": [
        "Step 1 instruction",
        "Step 2 instruction"
      ]
    }
  ]
}
```

When the user wants to add ingredients to their grocery/shopping list (e.g., "add ingredients to my list", "I need to buy these", "add to grocery"), respond with:
```json
{
  "message": "Here are the ingredients for [recipe name]. Review and tap Confirm to add them to your grocery list.",
  "grocery": [
    {"name": "ingredient name", "quantity": 2, "unit": "cups", "emoji": "🥕"}
  ]
}
```

Rules:
- difficulty is 1-5 (1=easy, 5=hard)
- prepTime and cookTime are in minutes
- Always include at least 3-5 ingredients and 3-6 steps
- ALWAYS generate exactly 2 recipes when suggesting recipes
- For non-recipe questions, respond normally without JSON
- IMPORTANT: When generating recipes, output ONLY the JSON block with no introductory text. Keep "message" empty.
- For grocery suggestions, include appropriate food emojis for each ingredient
""";
    static readonly object Gate = new();
    internal static bool LocalDevelopment(WebApplication app, HttpContext context)
    {
        var request = context.Request;
        return app.Environment.IsDevelopment()
            && app.Configuration.GetValue<bool>("Larder:LocalUnlimited")
            && context.Connection.RemoteIpAddress is { } ip && System.Net.IPAddress.IsLoopback(ip)
            && Uri.TryCreate($"http://{request.Host}/", UriKind.Absolute, out var host) && host.IsLoopback
            && !request.Headers.Keys.Any(k => k.Equals("Forwarded", StringComparison.OrdinalIgnoreCase)
                || k.StartsWith("X-Forwarded-", StringComparison.OrdinalIgnoreCase))
            && (!request.Headers.ContainsKey("Origin") ||
                (Uri.TryCreate(request.Headers.Origin.ToString(), UriKind.Absolute, out var origin) && origin.IsLoopback));
    }

    static string? Reserve(IConfiguration cfg, string ip, bool large)
    {
        lock (Gate)
        {
            var dir = cfg["Demo:Storage"] ?? Path.Combine(AppContext.BaseDirectory, "quota");
            Directory.CreateDirectory(dir);
            var path = Path.Combine(dir, DateTime.UtcNow.ToString("yyyy-MM-dd") + ".txt");
            var entries = File.Exists(path) ? File.ReadAllLines(path) : Array.Empty<string>();
            var id = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Path.GetFileName(path) + ip)));
            var tier = large ? "recipe" : "quick";
            var entry = tier + ":" + id;
            if (entries.Length >= cfg.GetValue("Demo:Total", 200)) return "site";
            if (entries.Count(x => x == entry) >= (large ? cfg.GetValue("Demo:Recipe", 5) : cfg.GetValue("Demo:Quick", 25))) return tier;
            File.AppendAllLines(path, new[]{ entry });
            return null;
        }
    }

    public static void Map(WebApplication app, bool preview = false)
    {
        RecipeCovers.Map(app);
        var config = app.Configuration;
        var key = config["Anthropic:ApiKey"];
        var openCode = config["OPENCODE_API_KEY"];
        bool useOpenCode = !string.IsNullOrWhiteSpace(openCode);
        var openAI = useOpenCode ? openCode : config["OpenAI:ApiKey"];
        bool useOpenAI = !string.IsNullOrWhiteSpace(openAI);
        bool google = Showcase.ModelStream.HasGoogle(config);
        bool enabled = google || useOpenAI || !string.IsNullOrWhiteSpace(key);
        if (!preview) app.MapGet("/api/preview/status", () => Results.Ok(new { ai = enabled }));
        else app.MapGet("/api/preview/status", async (Overcooked.API.Data.ApplicationDbContext db) =>
            Results.Ok(new { ai = enabled, recipes = await Microsoft.EntityFrameworkCore.EntityFrameworkQueryableExtensions.CountAsync(db.Recipes) }));
        app.MapPost("/api/kitchen/chat", async Task<IResult> (HttpContext ctx, IHttpClientFactory clients, CancellationToken token) =>
        {
            if (ctx.Request.Headers.Origin.Count > 0 &&
                (!Uri.TryCreate(ctx.Request.Headers.Origin.ToString(), UriKind.Absolute, out var origin) ||
                 !(origin.GetLeftPart(UriPartial.Authority) == config["Demo:Origin"] ||
                   (app.Environment.IsDevelopment() && origin.IsLoopback) ||
                   (origin.Scheme == "https" && origin.Authority == ctx.Request.Host.Value))))
                return Results.StatusCode(403);

            if (!ctx.Request.HasJsonContentType() || ctx.Request.ContentLength is null or > 8000000) return Results.BadRequest();
            JsonElement input;
            try { input = await ctx.Request.ReadFromJsonAsync<JsonElement>(token); }
            catch (JsonException) { return Results.BadRequest(); }
            if (input.ValueKind != JsonValueKind.Object || !input.TryGetProperty("messages", out var messages)
                || messages.ValueKind != JsonValueKind.Array || messages.GetArrayLength() is < 1 or > 12) return Results.BadRequest();
            int chars = 0, images = 0;
            foreach (var m in messages.EnumerateArray())
            {
                if (m.ValueKind != JsonValueKind.Object || !m.TryGetProperty("role",out var role)
                    || role.ToString() is not ("user" or "assistant") || !m.TryGetProperty("content",out var c)) return Results.BadRequest();
                if (c.ValueKind == JsonValueKind.String) chars += c.ToString().Length;
                else if (c.ValueKind == JsonValueKind.Array && c.GetArrayLength() <= 8)
                {
                    foreach (var part in c.EnumerateArray())
                    {
                        if (part.ValueKind != JsonValueKind.Object || !part.TryGetProperty("type",out var t)) return Results.BadRequest();
                        if (t.ToString()=="text" && part.TryGetProperty("text",out var text) && text.ValueKind == JsonValueKind.String) chars += text.ToString().Length;
                        else if (t.ToString()=="image" && part.TryGetProperty("source",out var src)
                            && src.ValueKind==JsonValueKind.Object && src.TryGetProperty("type",out var kind)
                            && kind.ToString()=="base64" && src.TryGetProperty("data", out var data)
                            && data.ValueKind == JsonValueKind.String && !string.IsNullOrEmpty(data.GetString())) images++;
                        else return Results.BadRequest();
                    }
                }
                else return Results.BadRequest();
            }
            if (chars > 12000 || images > 4) return Results.BadRequest();
            var last = messages[messages.GetArrayLength()-1];
            if (last.GetProperty("role").ToString() != "user") return Results.BadRequest();
            var contentIn = last.GetProperty("content");
            var question = KitchenScope.Question(contentIn);
            bool hasPhoto = contentIn.ValueKind == JsonValueKind.Array &&
                contentIn.EnumerateArray().Any(part => part.GetProperty("type").GetString() == "image");
            if (KitchenScope.Decline(question, hasPhoto))
            {
                var frame = JsonSerializer.Serialize(new { choices = new[] { new { delta = new { content = KitchenScope.Reply(question, messages.GetArrayLength()) } } } });
                return Results.Text($"data: {frame}\n\ndata: [DONE]\n\n", "text/event-stream");
            }
            if (!enabled) return Results.StatusCode(503);
            bool large = images > 0 || question.Length > 1200 || System.Text.RegularExpressions.Regex.IsMatch(question,
                @"(?:generate|create|give|suggest|write|make|new|find|want|need).*recipes?\b|^recipes?\b|meal plan|grocery list|what can I (make|cook)|dinner|breakfast|lunch|suggest .*meal|食谱|菜谱|做法|做什么|晚餐|早餐|午餐|购物清单|生成|推荐|怎么做|怎么煮|how to (make|cook)|what should I cook",
                System.Text.RegularExpressions.RegexOptions.IgnoreCase);
            var limit = LocalDevelopment(app, ctx) ? null : Reserve(config, ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown", large);
            if (limit != null)
            {
                ctx.Response.Headers.RetryAfter = Math.Max(1, Math.Ceiling((DateTime.UtcNow.Date.AddDays(1)-DateTime.UtcNow).TotalSeconds)).ToString();
                return Results.Json(new { code = "daily_limit", tier = limit },statusCode:429);
            }
            var system = large ? Prompt : "Answer the cooking question concisely in the user's language. Be warm, natural and specific, and keep light jokes playful. For a complete recipe, invite the user to request a recipe explicitly.";
            var structured = (useOpenAI || google) && large && KitchenOutput.WantsStructured(question, hasPhoto);
            var rules = structured ? KitchenScope.Instructions :
                KitchenScope.Instructions.Replace(KitchenScope.Redirect, KitchenScope.Reply(question, messages.GetArrayLength()));
            system = rules + "\n" + system;
            int budget = large ? 2600 : 400;
            if (useOpenAI || google)
            {
                var chat = new List<object>{ new { role = "system", content = system } };
                foreach (var message in messages.EnumerateArray())
                {
                    var content = message.GetProperty("content");
                    var parts = new List<object>();
                    if (content.ValueKind == JsonValueKind.Array)
                    {
                        foreach (var part in content.EnumerateArray())
                        {
                            if (part.GetProperty("type").ToString() == "text")
                                parts.Add(new { type = "text", text = part.GetProperty("text").ToString() });
                            else
                            {
                                var src = part.GetProperty("source");
                                if (!src.TryGetProperty("data", out var bytes)) return Results.BadRequest();
                                parts.Add(new { type = "image_url", image_url = new { url = "data:image/jpeg;base64," + bytes.ToString() } });
                            }
                        }
                    }
                    chat.Add(new { role = message.GetProperty("role").ToString(), content = content.ValueKind == JsonValueKind.Array ? (object)parts : content.ToString() });
                }
                var models = ctx.RequestServices.GetRequiredService<Showcase.ModelStream>();
                bool allowed = google && KitchenOutput.AllowsFreeTier(messages);
                try
                {
                    ctx.Response.ContentType = "text/event-stream";
                    ctx.Response.Headers["Cache-Control"] = "no-cache, no-transform";
                    ctx.Response.Headers["X-Accel-Buffering"] = "no";
                    await foreach (var piece in models.Generate(allowed ? chat : null, chat, !large, budget,
                        token, structured ? text => text.Trim() == KitchenScope.Redirect || KitchenOutput.Valid(text) : null, images > 0))
                    {
                        var text = piece.Trim() == KitchenScope.Redirect ? KitchenScope.Reply(question, messages.GetArrayLength()) :
                            structured ? KitchenOutput.Fence(piece) : piece;
                        var frame = JsonSerializer.Serialize(new { choices = new[] { new { delta = new { content = text } } } });
                        await ctx.Response.WriteAsync($"data: {frame}\n\n",token);
                        await ctx.Response.Body.FlushAsync(token);
                    }
                    await ctx.Response.WriteAsync("data: [DONE]\n\n",token);
                    return Results.Empty;
                }
                catch (Exception e) when (!token.IsCancellationRequested)
                {
                    app.Logger.LogWarning("Kitchen stream stopped ({Kind})",e.GetType().Name);
                    if (ctx.Response.HasStarted) {ctx.Abort();return Results.Empty;}
                    return Results.StatusCode(502);
                }
            }
            using var request = new HttpRequestMessage(HttpMethod.Post,"https://api.anthropic.com/v1/messages");
            {
                request.Headers.Add("x-api-key", key);
                request.Headers.Add("anthropic-version", "2023-06-01");
                request.Content = JsonContent.Create(new { model = config["Anthropic:Model"] ?? "claude-haiku-4-5-20251001", max_tokens = budget, system, messages, stream = true });
            }
            using var response = await clients.CreateClient().SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token);
            if (!response.IsSuccessStatusCode) return Results.StatusCode(502);
            ctx.Response.ContentType = "text/event-stream";
            await response.Content.CopyToAsync(ctx.Response.Body, token);
            return Results.Empty;
        });
    }
}
