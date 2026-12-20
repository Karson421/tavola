using System.Text.Json;
using System.Text.RegularExpressions;

internal static class KitchenOutput
{
    public static bool AllowsFreeTier(JsonElement messages)
    {
        foreach (var message in messages.EnumerateArray()) {
            var content = message.GetProperty("content");
            var text = content.ValueKind == JsonValueKind.String ? content.ToString() :
                string.Join(" ", content.EnumerateArray().Where(p=>p.TryGetProperty("text",out _)).Select(p=>p.GetProperty("text").ToString()));
            if (Regex.IsMatch(text, @"@|https?://|\d{7}|my name|allerg|diabet|medical|pregnan|过敏|我叫|糖尿病|怀孕", RegexOptions.IgnoreCase)) return false;
        }
        return true;
    }

    public static bool WantsStructured(string question, bool photo) =>
        Regex.IsMatch(question, @"(generate|create|suggest|give|make|write|want).*recipe|what can I (make|cook)|grocery JSON|生成食谱|推荐.*晚餐", RegexOptions.IgnoreCase | RegexOptions.Singleline);

    static string Body(string text) {
        var start=text.IndexOf('{');
        var end=text.LastIndexOf('}');
        return start>=0 && end>start ? text[start..(end+1)] : "";
    }
    public static string Fence(string text) => "```json\n"+Body(text)+"\n```";
    public static bool Valid(string text) {
        using var doc=JsonDocument.Parse(Body(text));
        var root=doc.RootElement;
        if(root.ValueKind!=JsonValueKind.Object) return false;
        static bool Named(JsonElement item,string key) => item.ValueKind==JsonValueKind.Object &&
            item.TryGetProperty(key,out var name) && name.ValueKind==JsonValueKind.String && !string.IsNullOrWhiteSpace(name.GetString());
        if(root.TryGetProperty("grocery",out var list)) return list.ValueKind==JsonValueKind.Array &&
            list.EnumerateArray().All(i=>Named(i,"name"));
        return root.TryGetProperty("recipes",out var recipes) && recipes.ValueKind==JsonValueKind.Array &&
            recipes.GetArrayLength()==2 && recipes.EnumerateArray().All(r=>Named(r,"title") &&
            r.TryGetProperty("ingredients",out var items) && items.ValueKind==JsonValueKind.Array &&
            items.GetArrayLength()>0 && items.EnumerateArray().All(i=>Named(i,"name")) &&
            r.TryGetProperty("steps",out var steps) && steps.ValueKind==JsonValueKind.Array &&
            steps.GetArrayLength()>0 && steps.EnumerateArray().All(s=>s.ValueKind==JsonValueKind.String));
    }
}
