const WORDS_PER_MINUTE = 200;

export const estimateReadingMinutes = (source: string): number => {
  const prose = source
    .replace(/<pre\b[^>]*>[\s\S]*?<\/pre>/gi, " ")
    .replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "")
    .replace(/^(?:import|export)\s[\s\S]*?;\s*$/gm, "")
    .replace(/<!--[\s\S]*?-->|\{\/\*[\s\S]*?\*\/\}/g, " ")
    .replace(
      /<script\b[^>]*>[\s\S]*?<\/script>|<style\b[^>]*>[\s\S]*?<\/style>/gi,
      " ",
    )
    .replace(/^(?:```|~~~)[\s\S]*?^(?:```|~~~).*$/gm, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*\[[^\]]+\]:.*$/gm, " ")
    .replace(/<[^>]*>|\{[^}]*\}|\[@[^\]]+\]|&(?:#\d+|#x[\da-f]+|\w+);/gi, " ");
  const words =
    prose.match(/[\p{L}\p{N}]+(?:[’'-][\p{L}\p{N}]+)*/gu)?.length ?? 0;

  return Math.max(1, Math.ceil(words / WORDS_PER_MINUTE));
};
