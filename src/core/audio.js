export const MAX_CUE_DURATION_SECONDS = 10;
export const MAX_CUE_BYTES = 10 * 1024 * 1024;

export const DEFAULT_VOICE_CUES = Object.freeze([
  Object.freeze({ text: "还在吗？看一眼你现在要做的事。", rate: 1.06, pitch: 1.02 }),
  Object.freeze({ text: "醒一醒，先说出下一步。", rate: 1.08, pitch: 1.06 }),
  Object.freeze({ text: "是不是有点困了？需要休息一下吗？", rate: 1.02, pitch: 1 }),
  Object.freeze({ text: "回到当前任务，只推进最小的一步。", rate: 1.04, pitch: 0.98 }),
  Object.freeze({ text: "注意力回到这里。你下一步准备做什么？", rate: 1.07, pitch: 1.03 }),
  Object.freeze({ text: "先停一下。现在的目标还清楚吗？", rate: 1.03, pitch: 1 }),
  Object.freeze({ text: "抬起头，深呼吸，再确认当前任务。", rate: 1, pitch: 0.97 }),
  Object.freeze({ text: "点到你了。用一句话回答下一步。", rate: 1.08, pitch: 1.05 })
]);

export function validateCueMetadata({ type, size, duration }) {
  if (typeof type !== "string" || !type.startsWith("audio/")) throw new TypeError("请选择音频文件");
  if (!Number.isFinite(size) || size <= 0 || size > MAX_CUE_BYTES) throw new RangeError("提醒音频不能超过 10 MB");
  if (!Number.isFinite(duration) || duration <= 0) throw new TypeError("无法读取音频时长");
  if (duration > MAX_CUE_DURATION_SECONDS) throw new RangeError("提醒音频最长 10 秒");
  return true;
}

export function cueLines(value) {
  const lines = [...new Set(String(value || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean))];
  if (lines.length > 12 || lines.some(line => [...line].length > 36)) {
    throw new RangeError("最多 12 句，每句最多 36 个字");
  }
  return lines;
}

export function chooseDefaultVoiceCue(random = Math.random, previousIndex = -1, settings = {}) {
  const lines = cueLines(settings.cueLines);
  const count = lines.length || DEFAULT_VOICE_CUES.length;
  let index = Math.floor(Math.max(0, Math.min(0.999999, random())) * count);
  if (index === previousIndex) index = (index + 1) % count;
  const name = settings.nickname?.trim() || "";
  const text = lines.length
    ? lines[index].replaceAll("{称呼}", () => name || "同学")
    : (name ? name + "，" : "") + DEFAULT_VOICE_CUES[index].text;
  return { index, cue: { text: [...text].slice(0, 80).join("") } };
}
