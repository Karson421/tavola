using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Net.Http.Headers;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.Json;

namespace Showcase;

public sealed class ModelStream(IHttpClientFactory factory, IConfiguration config, ILogger<ModelStream> log)
{
    const string Main = "gemini-3.5-flash-lite", Fast = "gemini-3.1-flash-lite";
    const string Google = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
    const string OpenCode = "https://opencode.ai/inference/openai/v1/chat/completions";
    const string OpenAI = "https://api.openai.com/v1/chat/completions";
    readonly ConcurrentDictionary<string,DateTimeOffset> cooldown = new();
    record Route(string Model, string Endpoint, string Key, object Messages);
    public static bool HasGoogle(IConfiguration c) =>
        !string.IsNullOrWhiteSpace(c["GEMINI_API_KEY"]) && c.GetValue("AI:GoogleEnabled", true);

    public async IAsyncEnumerable<string> Generate(object? googleMessages, object paidMessages,
        bool quick, int budget, [EnumeratorCancellation] CancellationToken token,
        Func<string,bool>? validate = null, bool photo = false)
    {
        List<Route> routes = [];
        if (googleMessages != null && HasGoogle(config)) {
            foreach (var model in quick ? new[]{Fast, Main} : new[]{Main, Fast})
                routes.Add(new(model, Google, config["GEMINI_API_KEY"]!, googleMessages));
        }
        if (!string.IsNullOrWhiteSpace(config["OPENCODE_API_KEY"]))
            routes.Add(new(config["OPENCODE_MODEL"] ?? "deepseek-v4.1-flash", OpenCode,
                config["OPENCODE_API_KEY"]!, paidMessages));
        else if (!string.IsNullOrWhiteSpace(config["ExternalServices:OpenAI:ApiKey"] ?? config["OpenAI:ApiKey"]))
            routes.Add(new(config["ExternalServices:OpenAI:Model"] ?? config[quick ? "OpenAI:QuickModel" : "OpenAI:RecipeModel"] ?? "gpt-6-luna",
                OpenAI, (config["ExternalServices:OpenAI:ApiKey"] ?? config["OpenAI:ApiKey"])!, paidMessages));

        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(token);
        deadline.CancelAfter(TimeSpan.FromSeconds(photo || validate != null ? 55 : 30));
        using var client = factory.CreateClient("model-stream");
        foreach (var route in routes) {
            deadline.Token.ThrowIfCancellationRequested();
            if (cooldown.TryGetValue(route.Model, out var until) && until > DateTimeOffset.UtcNow) continue;
            using var attempt = CancellationTokenSource.CreateLinkedTokenSource(deadline.Token);
            bool free = route.Endpoint == Google;
            attempt.CancelAfter(TimeSpan.FromSeconds(free ? (photo ? 9 : 5) : 18));
            var timer = Stopwatch.StartNew();
            await using var reader = Read(client, route, budget, attempt.Token).GetAsyncEnumerator();
            string initial;
            try {
                if (!await reader.MoveNextAsync()) throw new InvalidDataException();
                initial = reader.Current;
                log.LogInformation("{Model} first text {Elapsed} ms",route.Model,timer.ElapsedMilliseconds);
                attempt.CancelAfter(free && validate != null ? TimeSpan.FromSeconds(14) : Timeout.InfiniteTimeSpan);
                if (validate != null) {
                    var result = new StringBuilder(initial);
                    while (await reader.MoveNextAsync()) result.Append(reader.Current);
                    initial = result.ToString();
                    if (!validate(initial)) throw new InvalidDataException();
                }
            }
            catch (Exception e) when (free && !deadline.IsCancellationRequested &&
                e is HttpRequestException or OperationCanceledException or InvalidDataException or JsonException) {
                log.LogWarning("{Model} failed before display after {Elapsed} ms ({Kind})",route.Model,timer.ElapsedMilliseconds,e.GetType().Name);
                continue;
            }
            yield return initial;
            // No retries once the caller has received any text.
            if (validate == null)
                while (await reader.MoveNextAsync()) yield return reader.Current;
            log.LogInformation("{Model} finished {Elapsed} ms",route.Model,timer.ElapsedMilliseconds);
            yield break;
        }
        throw new InvalidOperationException("No model available.");
    }

    async IAsyncEnumerable<string> Read(HttpClient client, Route route, int budget,
        [EnumeratorCancellation] CancellationToken token)
    {
        var body = new Dictionary<string, object> {
            ["model"] = route.Model, ["messages"] = route.Messages, ["stream"] = true,
            [route.Endpoint == OpenAI ? "max_completion_tokens" : "max_tokens"] = budget
        };
        if (route.Endpoint == OpenCode && route.Model.StartsWith("deepseek-"))
            body["thinking"] = new { type = "disabled" };
        if (route.Endpoint == OpenAI) body["store"] = false;
        using var request = new HttpRequestMessage(HttpMethod.Post,route.Endpoint) {Content = JsonContent.Create(body)};
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer",route.Key);
        using var res = await client.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,token);
        if (!res.IsSuccessStatusCode) {
            log.LogWarning("{Model} returned {Code}",route.Model,(int)res.StatusCode);
            if (res.StatusCode == HttpStatusCode.TooManyRequests) {
                var retry = res.Headers.RetryAfter;
                cooldown[route.Model] = retry?.Date ?? DateTimeOffset.UtcNow.Add(retry?.Delta ?? TimeSpan.FromMinutes(1));
            } else if ((int)res.StatusCode < 500 && res.StatusCode != HttpStatusCode.RequestTimeout)
                throw new InvalidOperationException("Model rejected the request.");
            throw new HttpRequestException();
        }
        using var stream = new StreamReader(await res.Content.ReadAsStreamAsync(token));
        bool started = false;
        while (await stream.ReadLineAsync(token) is string line) {
            if (!line.StartsWith("data:")) continue;
            var data = line[5..].Trim();
            if (data == "[DONE]") yield break;
            if (data.Length == 0) continue;
            using var json = JsonDocument.Parse(data);
            var root = json.RootElement;
            if (root.TryGetProperty("error", out _)) throw new InvalidOperationException("Model stream error.");
            if (!root.TryGetProperty("choices",out var choices) || choices.GetArrayLength() == 0) continue;
            var choice = choices[0];
            var finish = choice.TryGetProperty("finish_reason",out var reason) ? reason.GetString() : null;
            if (finish is not (null or "stop" or "length")) throw new InvalidOperationException("Model stopped.");
            if (choice.TryGetProperty("delta",out var delta) && delta.ValueKind == JsonValueKind.Object) {
                if (delta.TryGetProperty("refusal",out var refusal) && refusal.ValueKind == JsonValueKind.String)
                    throw new InvalidOperationException("Model declined.");
                if (delta.TryGetProperty("content",out var content) && content.ValueKind == JsonValueKind.String) {
                    var text = content.GetString()!;
                    if (text.Length > 0 && (started || !string.IsNullOrWhiteSpace(text))) {
                        started = true;
                        yield return text;
                    }
                }
            }
            if (finish == "length") throw new InvalidDataException();
            if (finish == "stop") yield break;
        }
        throw new InvalidDataException("Incomplete model stream.");
    }
}

