export async function pickQuestion(generate, timeoutMs = 2500) {
  if (!generate) return null;
  let timer;
  try {
    const result = await Promise.race([
      generate(),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), timeoutMs); })
    ]);
    return result && !result.usedFallback && result.question ? result.question : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
