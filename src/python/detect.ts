/** 像不像 Python。新课程会写明 lang，这里只用来认没写的旧课程；认错了也只是多一个或少一个运行按钮。 */
export function isPython(code: string, lang?: string): boolean {
  if (lang) return /^(python|py|python3)$/i.test(lang.trim());
  const lines = code.split('\n').filter(l => l.trim() && !l.trim().startsWith('#'));
  if (lines.some(l => OTHER.test(l))) return false;
  return lines.some(l => PYTHON.test(l));
}
const OTHER = /[;{]\s*(\/\/.*)?$|^\s*(\/\/|\/\*|\$ |<\/?\w|const |let |var |function\b|fn |func |public |SELECT |INSERT |UPDATE |CREATE |FROM |use |end$|fi$|done$)|=>|:=.*[^)]$|&&|\|\|/;
const PYTHON = /^\s*((async )?def \w+\(.*:|class \w+.*:|from [\w.]+ import |import [\w.]+( as \w+)?(, *\w+)*\s*$|(for .+ in|if|while|with|elif) ?.+:|@\w)|^[A-Za-z_][\w.]*(\[.+\])?(, *\w+)* *[-+*/|&^]?= [^=]|^[A-Za-z_][\w.]*\(.*\)(\W.*)?(#.*)?$|\*\*/;
