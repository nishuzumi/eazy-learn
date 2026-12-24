"""把代码按顶层语句拆开，一条一条执行，像 IPython 那样给出每一步的结果。在 worker.js 里运行。"""
import ast
import contextlib
import sys
import time
import traceback

from pyodide.code import find_imports

LIMIT = 4000
FILE = "<code>"
# 前面的代码每条最多悄悄跑这么多秒。里面可能有死循环，不能连累后面的代码块
BEFORE_SECONDS = 0.5


def clip(text):
    return text if len(text) <= LIMIT else text[:LIMIT] + "…"


class Printed:
    """收集 print 的输出，超出上限的丢掉，免得死循环撑爆内存。"""

    def __init__(self):
        self.parts, self.size = [], 0

    def write(self, text):
        if self.size <= LIMIT:
            self.parts.append(text)
            self.size += len(text)
        return len(text)

    def flush(self):
        pass


def assigned(node):
    """这条语句直接改了哪些变量。不看函数和类里面的，循环变量也不算。"""
    names = []

    def target(t):
        if isinstance(t, (ast.Tuple, ast.List)):
            for x in t.elts:
                target(x)
        elif isinstance(t, ast.Name):
            names.append(t.id)
        elif isinstance(t, (ast.Subscript, ast.Attribute, ast.Starred)):
            target(t.value)

    def visit(n):
        if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
            return
        if isinstance(n, ast.Assign):
            for t in n.targets:
                target(t)
        elif isinstance(n, (ast.AugAssign, ast.AnnAssign)):
            target(n.target)
        for child in ast.iter_child_nodes(n):
            visit(child)

    visit(node)
    return list(dict.fromkeys(names))


def explain(error, lang):
    if isinstance(error, SyntaxError):
        where = "" if not error.lineno else f"Line {error.lineno}, " if lang == "en" else f"第 {error.lineno} 行，"
        return f"{where}{type(error).__name__}: {error.msg}"
    # Pyodide 会在找不到模块时附上几行安装说明，只留第一行
    return clip("".join(traceback.format_exception_only(error)).strip().split("\n")[0])


def allowed(module, modules):
    """标准库随时能用；别的库要装了对应的插件。"""
    return module in sys.stdlib_module_names or module in modules


def imports(code, modules):
    """代码要用、也允许用的模块。"""
    return [m for m in find_imports(code) if allowed(m.split(".")[0], modules)]


class TooLong(BaseException):
    """不继承 Exception，免得被代码里的 except Exception 接住。"""


def limit(seconds):
    end = time.monotonic() + seconds

    def check(*_):
        if time.monotonic() > end:
            sys.settrace(None)
            raise TooLong
        return check

    sys.settrace(check)


class Session:
    def __init__(self, code, before, lang="zh"):
        self.lang = lang  # 界面语言，出错说明用它
        self.space = {"__name__": "__main__"}
        self.missing = None
        for earlier in before:
            try:
                units = self.split(earlier)
            except SyntaxError:
                continue
            for unit in units:
                # 导入 numpy 本来就慢，不限时
                if not isinstance(unit[2][0], (ast.Import, ast.ImportFrom)):
                    limit(BEFORE_SECONDS)
                try:
                    self.run(unit)
                finally:
                    sys.settrace(None)
        self.units = self.split(code)

    @staticmethod
    def split(code):
        """[开始行, 结束行, 语句们]，行号从 1 开始。写在同一行的几条语句算一步。"""
        units = []
        for node in ast.parse(code, FILE).body:
            start = min([node.lineno, *(d.lineno for d in getattr(node, "decorator_list", []))])
            if units and start <= units[-1][1]:
                units[-1][1] = max(units[-1][1], node.end_lineno)
                units[-1][2].append(node)
            else:
                units.append([start, node.end_lineno, [node]])
        return units

    def lines(self):
        return [unit[:2] for unit in self.units]

    def step(self, n):
        return self.run(self.units[n])

    def run(self, unit):
        printed, values, error, missing = Printed(), [], None, None
        try:
            with contextlib.redirect_stdout(printed), contextlib.redirect_stderr(printed):
                for node in unit[2]:
                    if isinstance(node, ast.Expr):
                        value = eval(compile(ast.Expression(node.value), FILE, "eval"), self.space)
                        if value is not None:
                            self.space["_"] = value
                            values.append(["", clip(repr(value))])
                    else:
                        exec(compile(ast.Module([node], []), FILE, "exec"), self.space)
                        for name in assigned(node):
                            if name in self.space:
                                values.append([name, clip(repr(self.space[name]))])
        except BaseException as e:  # 包括 SystemExit
            error = explain(e, self.lang)
            if isinstance(e, ModuleNotFoundError):
                missing = self.missing = (e.name or "").split(".")[0]
            elif isinstance(e, NameError):
                missing = self.missing  # 多半是前面缺的那个模块里的
        return {"printed": clip("".join(printed.parts)), "values": values, "error": error, "missing": missing}
