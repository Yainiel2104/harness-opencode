// Tests for comandos.js: which simple commands a command line really runs.
// The reader only reads: it never decides whether a command is push, deploy or a deletion.
const test = require("node:test");
const assert = require("node:assert");

const { splitCommands, words, invocations, MAX_DEPTH } = require("./comandos");
const { ruleFor } = require("./reglas");

// Context of reglas.test.js: the rules only need these four folders.
const CTX = {
  cwd: "C:/p/uno",
  allowedRoots: ["C:/tmp/raiz"],
  home: "C:/Users/u",
  tmp: "C:/tmp",
};

// The names of the simple commands, "?" for the ones the reader could not read.
function names(cmd, shell) {
  return invocations(cmd, shell).map((i) => (i.unreadable ? "?" : i.name));
}

test("splitCommands 1: && || ; | & separate, in order", () => {
  assert.deepStrictEqual(splitCommands("a && b || c; d | e & f"), ["a", "b", "c", "d", "e", "f"]);
});

test("splitCommands 2: separators inside quotes are text", () => {
  assert.deepStrictEqual(splitCommands('echo "a && b"'), ['echo "a && b"']);
  assert.deepStrictEqual(splitCommands("echo 'a; b'"), ["echo 'a; b'"]);
});

test("splitCommands 3: $(...) and `...` run their content, also inside double quotes", () => {
  for (const cmd of [
    "x $(git push) y",
    "x `git push` y",
    'echo "$(git push)"',
    'echo "`git push`"',
  ]) {
    assert.ok(splitCommands(cmd).includes("git push"), `${cmd} -> ${JSON.stringify(splitCommands(cmd))}`);
  }
});

test("splitCommands 4: inside single quotes a substitution is text", () => {
  const parts = splitCommands("echo '$(git push)'");
  assert.ok(!parts.includes("git push"), JSON.stringify(parts));
});

test("splitCommands 5: groups cut, and a newline separates", () => {
  assert.ok(splitCommands("(cd a; git push)").includes("git push"));
  assert.ok(splitCommands("{ git push; }").includes("git push"));
  assert.deepStrictEqual(splitCommands("a\nb"), ["a", "b"]);
});

test("splitCommands 6: redirections keep their & and ${...} is one word", () => {
  assert.deepStrictEqual(splitCommands("make 2>&1 | tee log"), ["make 2>&1", "tee log"]);
  assert.deepStrictEqual(splitCommands("cmd &> out"), ["cmd &> out"]);
  assert.deepStrictEqual(splitCommands("echo ${HOME}/x"), ["echo ${HOME}/x"]);
});

test("splitCommands 7: a heredoc body is text, not commands", () => {
  const commit = 'git commit -m "$(cat <<\'EOF\'\nfix: git push queue\nEOF\n)"';
  const parts = splitCommands(commit);
  assert.ok(!parts.some((p) => p.includes("git push")), JSON.stringify(parts));

  const cat = splitCommands("cat <<EOF > f\nssh x\nEOF\nls");
  assert.ok(cat.includes("ls"), JSON.stringify(cat));
  assert.ok(!cat.some((p) => p.includes("ssh x")), JSON.stringify(cat));

  const striped = splitCommands('cat <<-"FIN"\n\tssh x\n\tFIN\nls');
  assert.ok(striped.includes("ls"), JSON.stringify(striped));
  assert.ok(!striped.some((p) => p.includes("ssh x")), JSON.stringify(striped));
});

test("splitCommands 8: PowerShell reads the backtick as an escape", () => {
  assert.deepStrictEqual(splitCommands("echo a`;b", "PowerShell"), ["echo a`;b"]);
  assert.ok(splitCommands('echo "$(git push)"', "PowerShell").includes("git push"));
  assert.deepStrictEqual(splitCommands("a; b", "PowerShell"), ["a", "b"]);
});

test("splitCommands 9: 1 MB of text stays linear", () => {
  const big = "a ".repeat(500000);
  const t0 = Date.now();
  const parts = splitCommands(big);
  const ms = Date.now() - t0;
  assert.strictEqual(parts.length, 1);
  assert.ok(ms < 2000, `tardó ${ms} ms`);
});

test("splitCommands 10: never throws on empty or unclosed input", () => {
  assert.deepStrictEqual(splitCommands(""), []);
  assert.deepStrictEqual(splitCommands(null), []);
  assert.deepStrictEqual(splitCommands(undefined), []);
  assert.deepStrictEqual(splitCommands('echo "a'), ['echo "a']);
  const unclosed = splitCommands("$(git push");
  assert.ok(unclosed.includes("git push"), JSON.stringify(unclosed));
  // No entry point throws on the same inputs, whatever the shell.
  for (const bad of ["", null, undefined, 'echo "a', "$(git push"]) {
    for (const shell of ["Bash", "PowerShell", "cmd"]) {
      assert.doesNotThrow(() => splitCommands(bad, shell));
      assert.doesNotThrow(() => words(bad));
      assert.doesNotThrow(() => words(bad, shell));
      assert.doesNotThrow(() => invocations(bad, shell));
    }
  }
});

// C1: a heredoc inside `$( ... )` hides what follows it only if the reader does not know the
// heredoc: the `'` of "don't" in the body used to open a quote that never closes. This is the
// shape Claude Code uses to commit.
test("C1: a quote or a paren in a heredoc body inside $() does not swallow the rest", () => {
  for (const body of ["fix: don't break", "fix: handle ( case", 'say "hi']) {
    const cmd = `git commit -m "$(cat <<'EOF'\n${body}\nEOF\n)" && git push`;
    const list = invocations(cmd);
    assert.ok(
      list.some((i) => i.name === "git" && i.words[0] === "push"),
      `${body} -> ${JSON.stringify(list)}`,
    );
    for (const inv of list) {
      assert.ok(!inv.unreadable, `${body} -> ${JSON.stringify(inv)}`);
      assert.ok(!inv.name.startsWith('"'), `${body} -> ${JSON.stringify(inv.name)}`);
      assert.ok(!inv.name.includes("&&"), `${body} -> ${JSON.stringify(inv.name)}`);
    }
  }
});

// C1 test 2: the `#` of the body is not read yet (that is C2); the point here is that the `'`
// does not swallow what follows the substitution.
test("C1: a body inside the substitution with a quote does not swallow the rest", () => {
  const cmd = 'git commit -m "$(cat <<\'EOF\'\n# don\'t\nls\nEOF\n)" && git push';
  assert.ok(
    invocations(cmd).some((i) => i.name === "git" && i.words[0] === "push"),
    JSON.stringify(invocations(cmd)),
  );
  assert.ok(names("# don't\nls\ngit push").includes("git"), JSON.stringify(names("# don't\nls\ngit push")));
});

test("C1: a heredoc inside $() with a quote in the body keeps the next line readable", () => {
  const cmd = 'git commit -m "$(cat <<\'EOF\'\nfix: don\'t\nEOF\n)"\ngit push origin HEAD';
  assert.ok(
    names(cmd).includes("git"),
    JSON.stringify(names(cmd)),
  );
  assert.ok(
    invocations(cmd).some((i) => i.name === "git" && i.words[0] === "push"),
    JSON.stringify(invocations(cmd)),
  );
});

// C2: a `#` that starts a word is a comment, not text: a quote inside it used to open a quote
// that hid the rest of the command.
test("C2: a comment hides the rest of its line, not the next one", () => {
  assert.deepStrictEqual(names("# let's check\ngit push"), ["git"]);
  assert.deepStrictEqual(names("git add -A && git commit -m x # don't forget\ngit push"), ["git", "git", "git"]);
  // Inside the substitution the `#` hides `don't`, so the `'` does not open a quote.
  assert.deepStrictEqual(names('git commit -m "$(# don\'t\nls\n)" && git push'), ["ls", "git", "git"]);
});

test("C2: PowerShell reads # and <# #> as comments too", () => {
  assert.deepStrictEqual(names("# don't\nRemove-Item -Recurse C:/x", "PowerShell"), ["remove-item"]);
  assert.deepStrictEqual(names("<# it's #> git push", "PowerShell"), ["git"]);
});

test("C2: a # that does not start a word is text", () => {
  assert.deepStrictEqual(invocations("echo a#b")[0].words, ["a#b"]);
  assert.deepStrictEqual(invocations("echo ${#x} $#")[0].words, ["${#x}", "$#"]);
  assert.deepStrictEqual(names('echo "# x" && ls'), ["echo", "ls"]);
  assert.deepStrictEqual(names('gh pr create --body "Closes #12" && git push'), ["gh", "git"]);
  assert.deepStrictEqual(names("curl http://x/#/a && git push"), ["curl", "git"]);
  // cmd has no `#` comments.
  assert.deepStrictEqual(splitCommands("echo a # b && ls", "cmd"), ["echo a # b", "ls"]);
});

test("C2: a comment comes before a heredoc", () => {
  assert.deepStrictEqual(names("# cat <<EOF\ngit push"), ["git"]);
});

// I1: `if`, `then`, `do`, `!` are the grammar of the shell, not commands of their own.
test("I1: reserved words are not the command of a part", () => {
  const list = invocations("for r in a b; do git push $r; done");
  assert.ok(
    list.some((i) => i.name === "git" && i.words[0] === "push"),
    JSON.stringify(list),
  );
  assert.ok(!list.some((i) => i.name === "do" || i.name === "done"), JSON.stringify(list));
  assert.deepStrictEqual(names("if true; then rm -rf build; fi"), ["true", "rm"]);
  assert.deepStrictEqual(names("if git push origin main; then echo ok; fi"), ["git", "echo"]);
  assert.deepStrictEqual(names("! git push"), ["git"]);
  assert.deepStrictEqual(names("while true; do ssh x; done"), ["true", "ssh"]);
  assert.deepStrictEqual(names("else git push"), ["git"]);
});

// I2: in Bash a backslash escapes; in PowerShell and cmd it is a path character.
test("I2: a backslash escapes in Bash, and only in Bash", () => {
  assert.deepStrictEqual(names("echo 'it'\\''s' && git push"), ["echo", "git"]);
  assert.deepStrictEqual(names('echo "a \\" b" && git push'), ["echo", "git"]);
  assert.deepStrictEqual(splitCommands("echo a\\;b"), ["echo a\\;b"]);
  assert.ok(
    invocations('bash -c "echo \\"done\\"; git push"').some((i) => i.name === "git"),
    JSON.stringify(invocations('bash -c "echo \\"done\\"; git push"')),
  );
  assert.deepStrictEqual(names('Remove-Item "C:\\x\\" -Recurse; git push', "PowerShell"), ["remove-item", "git"]);
  const rm = invocations("rm -rf C:\\x\\y && ls");
  assert.deepStrictEqual(rm.map((i) => i.name), ["rm", "ls"]);
  assert.deepStrictEqual(rm[0].words, ["-rf", "C:\\x\\y"]);
  assert.deepStrictEqual(names('cd "C:\\Users\\x" && git push'), ["cd", "git"]);
});

test("I2: words keeps the backslash, except the four escapes Bash honors in double quotes", () => {
  assert.deepStrictEqual(words('git commit -m "a \\" b"', "Bash"), ["git", "commit", "-m", 'a " b']);
  assert.deepStrictEqual(words("rm -rf C:\\x\\y", "Bash"), ["rm", "-rf", "C:\\x\\y"]);
  assert.deepStrictEqual(words("rm -rf C:\\x\\y"), ["rm", "-rf", "C:\\x\\y"]);
});

// I3: a line continuation joins the two lines instead of cutting the command.

const BS = String.fromCharCode(92);

test("I3: a line continuation joins the line", () => {
  // A real backslash followed by a real newline.
  const cont = BS + "\n";
  const ps = invocations('powershell -NoProfile -Command ' + cont + '  "Remove-Item -Recurse C:/x"');
  assert.deepStrictEqual(
    ps.map((i) => ({ shell: i.shell, name: i.name })),
    [{ shell: "PowerShell", name: "remove-item" }],
  );

  const rm = invocations("rm " + cont + "  -rf build");
  assert.strictEqual(rm.length, 1);
  assert.strictEqual(rm[0].name, "rm");
  assert.deepStrictEqual(rm[0].words, ["-rf", "build"]);

  const git = invocations("bash -c " + cont + " 'git push'");
  assert.strictEqual(git.length, 1);
  assert.strictEqual(git[0].name, "git");
  assert.deepStrictEqual(git[0].words, ["push"]);

  // Two real backslashes pair first, so no continuation is left.
  assert.deepStrictEqual(names("echo " + BS + BS + "\n" + "git push"), ["echo", "git"]);
});

test("I3: PowerShell joins the line with a backtick", () => {
  const ps = invocations("Remove-Item -Recurse `\n C:/x", "PowerShell");
  assert.strictEqual(ps.length, 1, JSON.stringify(ps));
  assert.strictEqual(ps[0].name, "remove-item");
  assert.deepStrictEqual(ps[0].words, ["-Recurse", "C:/x"]);
});

// I4: `cmd //c` is the form Git Bash uses for `/c`.
test("I4: cmd accepts //c and //k like /c and /k", () => {
  assert.deepStrictEqual(invocations("cmd //c rd /s /q C:\\x"), [
    { shell: "cmd", name: "rd", words: ["/s", "/q", "C:\\x"], assignments: {}, text: "rd /s /q C:\\x" },
  ]);
  assert.deepStrictEqual(names("cmd //k git push"), ["git"]);
  assert.deepStrictEqual(names("cmd /c git push"), ["git"]);
  assert.deepStrictEqual(names("cmd /C git push"), ["git"]);
  assert.deepStrictEqual(names('cmd /s /c "git push"'), ["git"]);
});

// I5: the version of the package is not part of its name.
test("I5: a package runner drops the version of the package", () => {
  const npx = invocations("npx vercel@latest deploy --prod");
  assert.strictEqual(npx[0].name, "vercel");
  assert.deepStrictEqual(npx[0].words, ["deploy", "--prod"]);
  assert.deepStrictEqual(names("npx -y wrangler@3 deploy"), ["wrangler"]);
  assert.deepStrictEqual(names("pnpm dlx vercel@33.0.1"), ["vercel"]);
  assert.deepStrictEqual(names("npx @scope/tool@2 run"), ["tool"]);
  assert.deepStrictEqual(names("npx vercel"), ["vercel"]);
});

// I6: `powershell "..."` without -Command runs its first non-option word; `sudo -iu` takes a value.
test("I6: powershell without -Command runs its first word that is not an option", () => {
  const ps = invocations('powershell "Remove-Item -Recurse C:/x"');
  assert.strictEqual(ps.length, 1);
  assert.deepStrictEqual({ shell: ps[0].shell, name: ps[0].name }, { shell: "PowerShell", name: "remove-item" });
  assert.deepStrictEqual(names('pwsh -NoProfile "git push"'), ["git"]);

  assert.deepStrictEqual(invocations("pwsh ./deploy.ps1 -x"), [
    { shell: "PowerShell", name: "deploy", words: ["-x"], assignments: {}, text: "pwsh ./deploy.ps1 -x" },
  ]);

  assert.deepStrictEqual(names('powershell -NoProfile -ExecutionPolicy Bypass -Command "git push"'), ["git"]);
  assert.deepStrictEqual(names("powershell -ExecutionPolicy Bypass -File C:/s/deploy.ps1"), ["deploy"]);
  assert.deepStrictEqual(names("powershell -ep bypass ./deploy.ps1"), ["deploy"]);
  assert.deepStrictEqual(names('powershell -exec bypass "git push"'), ["git"]);
});

test("I6: sudo takes the value of its grouped options, xargs its own", () => {
  assert.deepStrictEqual(names("sudo -iu root git push"), ["git"]);
  assert.deepStrictEqual(names("sudo -E git push"), ["git"]);
  assert.deepStrictEqual(names("xargs -n 1 git push"), ["git"]);
  assert.deepStrictEqual(names("xargs -P 4 -L 1 git push"), ["git"]);
});

// I7: -ArgumentList takes a list, comma separated.
test("I7: Start-Process splits -ArgumentList on commas", () => {
  for (const cmd of ["Start-Process git -ArgumentList 'push','origin'", "Start-Process git -ArgumentList push,origin"]) {
    const list = invocations(cmd, "PowerShell");
    assert.strictEqual(list.length, 1, cmd);
    assert.strictEqual(list[0].name, "git", cmd);
    assert.ok(list[0].words.includes("push"), `${cmd} -> ${JSON.stringify(list[0].words)}`);
    assert.ok(list[0].words.includes("origin"), `${cmd} -> ${JSON.stringify(list[0].words)}`);
  }
});

test("words: quotes are removed and a backslash is a literal path character", () => {
  assert.deepStrictEqual(words("git commit -m \"a b\" 'c d'"), ["git", "commit", "-m", "a b", "c d"]);
  assert.deepStrictEqual(words("rm -rf C:\\x\\y"), ["rm", "-rf", "C:\\x\\y"]);
  assert.deepStrictEqual(words('a"b c"d'), ["ab cd"]);
  assert.deepStrictEqual(words(""), []);
});

test("invocations 1: a leading assignment is not the command", () => {
  assert.deepStrictEqual(invocations("FOO=1 git push"), [
    { shell: "Bash", name: "git", words: ["push"], assignments: { FOO: "1" }, text: "FOO=1 git push" },
  ]);
});

test("invocations 2: every wrapper is unwrapped to the command it runs", () => {
  const cases = [
    "sudo -u root git push",
    "env -i A=1 git push",
    "timeout 30 git push",
    "timeout -s KILL -k 5 10 git push",
    "nohup git push",
    "time git push",
    "exec git push",
    "command git push",
    "nice -n 5 git push",
    "stdbuf -oL git push",
    "stdbuf -o L git push",
    "winpty git push",
    "wsl git push",
    "wsl -d Ubuntu -- git push",
    "wsl -e git push",
    "call git push",
    "xargs -I {} git push",
    'eval "git push"',
    "eval git push",
    'bash -c "git push"',
    "sh -lc 'git push'",
    "zsh -c 'git push'",
    'pwsh -c "git push"',
    'powershell -Command "git push"',
    "cmd /c git push",
    '"C:/Program Files/Git/bin/git.exe" push',
    "GIT.EXE push",
  ];
  for (const cmd of cases) {
    const list = invocations(cmd);
    assert.strictEqual(list.length, 1, `${cmd} -> ${JSON.stringify(list)}`);
    assert.strictEqual(list[0].unreadable, undefined, cmd);
    assert.strictEqual(list[0].name, "git", cmd);
    assert.strictEqual(list[0].words[0], "push", cmd);
  }
});

test("invocations 3: a package runner runs the package, not itself", () => {
  for (const cmd of [
    "npx vercel",
    "bunx vercel",
    "pnpm dlx vercel",
    "yarn dlx vercel",
    "npm exec vercel",
    "npm exec -- vercel",
    "npx -y vercel",
  ]) {
    assert.deepStrictEqual(names(cmd), ["vercel"], cmd);
  }
});

test("invocations 4: a shell -c gives one invocation per command inside", () => {
  const list = invocations('bash -c "ssh a; ssh b"');
  assert.deepStrictEqual(list.map((i) => i.name), ["ssh", "ssh"]);
  assert.deepStrictEqual(list.map((i) => i.text), ["ssh a", "ssh b"]);
});

test("invocations 5: PowerShell and cmd wrappers change the shell of what they run", () => {
  const ps = invocations('powershell -Command "Remove-Item -Recurse C:/x"');
  assert.strictEqual(ps.length, 1);
  assert.strictEqual(ps[0].shell, "PowerShell");
  assert.strictEqual(ps[0].name, "remove-item");

  const cmd = invocations("cmd /c rd /s /q C:\\x");
  assert.deepStrictEqual(cmd, [
    { shell: "cmd", name: "rd", words: ["/s", "/q", "C:\\x"], assignments: {}, text: "rd /s /q C:\\x" },
  ]);
});

test("invocations 6: an encoded PowerShell command cannot be read", () => {
  for (const cmd of ["powershell -EncodedCommand ZQA=", "pwsh -enc ZQA=", "pwsh -ec ZQA=", "powershell -e ZQA="]) {
    const list = invocations(cmd);
    assert.strictEqual(list.length, 1, cmd);
    assert.strictEqual(list[0].unreadable, true, cmd);
    assert.strictEqual(list[0].motivo, "comando codificado que no puedo leer", cmd);
  }
});

test("invocations 7: powershell -File runs the script by its name", () => {
  assert.deepStrictEqual(invocations("powershell -File C:/s/deploy.ps1 -x"), [
    { shell: "PowerShell", name: "deploy", words: ["-x"], assignments: {}, text: "powershell -File C:/s/deploy.ps1 -x" },
  ]);
});

test("invocations 8: PowerShell expression and process wrappers", () => {
  assert.deepStrictEqual(names('iex "git push"', "PowerShell"), ["git"]);
  assert.deepStrictEqual(names("Invoke-Expression 'git push'", "PowerShell"), ["git"]);

  const start = invocations('Start-Process git -ArgumentList "push"', "PowerShell");
  assert.strictEqual(start.length, 1);
  assert.strictEqual(start[0].name, "git");
  assert.ok(start[0].words.includes("push"), JSON.stringify(start[0]));

  const filePath = invocations("Start-Process -FilePath git -ArgumentList 'push origin'", "PowerShell");
  assert.strictEqual(filePath.length, 1);
  assert.strictEqual(filePath[0].name, "git");
  assert.ok(filePath[0].words.includes("push"), JSON.stringify(filePath[0]));

  assert.deepStrictEqual(names("& git push", "PowerShell"), ["git"]);
});

test("invocations 9: too many wrapper levels are unreadable", () => {
  const list = invocations("eval eval eval eval eval git push");
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].unreadable, true);
  assert.strictEqual(list[0].motivo, "demasiados niveles de envoltorio");
  assert.strictEqual(MAX_DEPTH, 4);
});

test("invocations 10: one invocation per part, and nothing for empty input", () => {
  assert.deepStrictEqual(names("cd x && git push"), ["cd", "git"]);
  assert.deepStrictEqual(invocations(""), []);
  assert.deepStrictEqual(invocations(null), []);
  assert.deepStrictEqual(invocations(undefined), []);
  assert.deepStrictEqual(invocations("FOO=1"), []);
});

test("invocations 11: a script is not a wrapper", () => {
  assert.deepStrictEqual(invocations("bash scripts/deploy.sh"), [
    { shell: "Bash", name: "bash", words: ["scripts/deploy.sh"], assignments: {}, text: "bash scripts/deploy.sh" },
  ]);
});

test("must keep working: a commit message is one word, never a command", () => {
  const list = invocations('git commit -m "feat: push queue and rm -rf docs"');
  assert.deepStrictEqual(list.map((i) => i.name), ["git"]);
  assert.deepStrictEqual(list[0].words, ["commit", "-m", "feat: push queue and rm -rf docs"]);
});

// I1 (attempt 3): the `'\''` idiom. Outside quotes in Bash a `\'` is one quote, not a backslash
// plus a quote that opens a string: `bash -c 'echo '\''hi'\''; git push'` runs `echo 'hi'; git
// push` inside, and `git push` has to come out as a command of its own.
test("I1: the '\\'' idiom of a quoted -c line keeps its inner commands", () => {
  const t1 = "bash -c 'echo '" + BS + "'" + "'hi'" + BS + "'" + "'; git push'";
  const list = invocations(t1);
  // The inner line is read after unwrapping `-c`: `splitCommands` alone does not go in there.
  assert.ok(
    list.some((i) => i.name === "git" && i.words[0] === "push"),
    JSON.stringify(list),
  );
  assert.deepStrictEqual(
    list.map((i) => [i.name, i.words]),
    [["echo", ["hi"]], ["git", ["push"]]],
  );
});

test("I1: the '\\'' idiom of a sh -c line keeps its inner commands", () => {
  const t2 = "sh -c 'cd '" + BS + "'" + "'/tmp'" + BS + "'" + "' && rm -rf build'";
  assert.deepStrictEqual(
    invocations(t2).map((i) => [i.name, i.words]),
    [["cd", ["/tmp"]], ["rm", ["-rf", "build"]]],
  );
});

test("I1: words reads \\' and \\\" outside quotes as the quote, in Bash only", () => {
  assert.deepStrictEqual(words("echo it" + BS + "'s"), ["echo", "it's"]);
  assert.deepStrictEqual(words("say " + BS + '"hi' + BS + '"'), ["say", '"hi"']);
  // Any other backslash outside quotes is still a literal path character.
  assert.deepStrictEqual(words("rm -rf C:" + BS + "x" + BS + "y"), ["rm", "-rf", "C:\\x\\y"]);
  // PowerShell and cmd read the backslash as a path character, so nothing changes there.
  assert.deepStrictEqual(words("echo a" + BS + "'b", "PowerShell"), ["echo", "a\\b"]);
  assert.deepStrictEqual(words("echo a" + BS + "'b", "cmd"), ["echo", "a\\b"]);
});

// ------------------------------------------------ attempt 4, I1: must keep working

test("keep: the spaced form of a PowerShell assignment reads as today", () => {
  assert.deepStrictEqual(invocations('$env:DOCKER_HOST = "ssh://kn-app"', "PowerShell"), [
    {
      shell: "PowerShell",
      name: "$env:docker_host",
      words: ["=", "ssh://kn-app"],
      assignments: {},
      text: '$env:DOCKER_HOST = "ssh://kn-app"',
    },
  ]);
  const local = invocations('$env:DOCKER_HOST = "npipe:////./pipe/docker_engine"', "PowerShell");
  assert.strictEqual(local.length, 1);
  assert.deepStrictEqual(local[0].words, ["=", "npipe:////./pipe/docker_engine"]);
});

test("keep: a quoted value or a number on the right is not a command", () => {
  assert.deepStrictEqual(names('$msg = "git push queue"', "PowerShell"), ["$msg"]);
  assert.deepStrictEqual(names("$x = 5", "PowerShell"), ["$x"]);
  assert.deepStrictEqual(names("$dir = $releaseDir", "PowerShell"), ["$dir"]);
  assert.deepStrictEqual(names("$x = $env:DOCKER_HOST", "PowerShell"), ["$x"]);
});

test("keep: a value that starts with $ runs nothing, and no rule fires", () => {
  for (const line of ["$dir = $releaseDir", "$x = $env:DOCKER_HOST"]) {
    const list = invocations(line, "PowerShell");
    assert.strictEqual(list.length, 1, line);
    assert.strictEqual(ruleFor(list[0], CTX), null, line);
  }
});

test("keep: the text of an assignment is the whole part", () => {
  assert.strictEqual(invocations("$env:TEMP = C:/otro", "PowerShell")[0].text, "$env:TEMP = C:/otro");
});

test("keep: Bash and cmd assignments do not change", () => {
  assert.deepStrictEqual(invocations("FOO=1 git push"), [
    { shell: "Bash", name: "git", words: ["push"], assignments: { FOO: "1" }, text: "FOO=1 git push" },
  ]);
  assert.deepStrictEqual(names("$x=1 git push"), ["$x=1"]);
  const cmd = invocations("set DOCKER_HOST=ssh://x", "cmd");
  assert.strictEqual(cmd.length, 1);
  assert.strictEqual(cmd[0].name, "set");
});

test("keep: the commit message on the right of an assignment stays one word", () => {
  const list = invocations('$x = git commit -m "feat: push queue and rm -rf docs"', "PowerShell");
  assert.strictEqual(list[0].name, "$x");
  assert.deepStrictEqual(list[0].words, ["=", "git", "commit", "-m", "feat: push queue and rm -rf docs"]);
  for (const one of list) {
    assert.ok(!["push", "rm", "docs"].includes(one.name), JSON.stringify(one));
  }
});

test("keep: what is not an assignment does not change", () => {
  const eq = invocations("$x -eq 1", "PowerShell");
  assert.strictEqual(eq.length, 1);
  assert.strictEqual(eq[0].name, "$x");
  assert.deepStrictEqual(eq[0].words, ["-eq", "1"]);
  assert.deepStrictEqual(names("$LASTEXITCODE", "PowerShell"), ["$lastexitcode"]);
  for (const line of ["$x = (git push)", "$x = $(git push)"]) {
    assert.ok(
      invocations(line, "PowerShell").some((i) => i.name === "git" && i.words[0] === "push"),
      line,
    );
  }
});

test("keep: an assignment against the docker of this machine is not a deploy", () => {
  for (const line of [
    '$env:DOCKER_HOST = "npipe:////./pipe/docker_engine"',
    '$env:DOCKER_HOST = "unix:///var/run/docker.sock"',
    '$env:DOCKER_HOST="unix:///var/run/docker.sock"',
    '$env:DOCKER_HOST="npipe:////./pipe/docker_engine"',
  ]) {
    const list = invocations(line, "PowerShell");
    assert.ok(list.length > 0, line);
    for (const one of list) assert.strictEqual(ruleFor(one, CTX), null, `${line} -> ${one.name}`);
  }
});

test("keep: the normal work of a phase in PowerShell is not denied", () => {
  for (const line of [
    "$ErrorActionPreference = 'Stop'",
    "$r = node --test a.test.js",
    "$s = git status --porcelain",
    "$h = git rev-parse HEAD",
    "$out = npm test 2>&1",
    '$env:NODE_ENV = "test"',
  ]) {
    for (const one of invocations(line, "PowerShell")) {
      assert.strictEqual(ruleFor(one, CTX), null, `${line} -> ${one.name} ${JSON.stringify(one.words)}`);
    }
  }
});

test("keep: assignments that nest inside the limit are not unreadable", () => {
  assert.ok(!invocations("$a = $b = $c = $d = 1", "PowerShell").some((i) => i.unreadable === true));
  const nested = invocations('powershell -Command "$a = $b = git status"');
  assert.ok(!nested.some((i) => i.unreadable === true), JSON.stringify(nested));
});

// ------------------------------------------------ attempt 4, I1: PowerShell assignments

// I1.1: a part that starts with `$env:X=...` was read as the command of the right side.
test("I1: an assignment at the start of a part is not the command", () => {
  assert.deepStrictEqual(invocations('$env:DOCKER_HOST="ssh://kn-app"; docker compose up -d', "PowerShell"), [
    {
      shell: "PowerShell",
      name: "$env:docker_host",
      words: ["=", "ssh://kn-app"],
      assignments: {},
      text: '$env:DOCKER_HOST="ssh://kn-app"',
    },
    { shell: "PowerShell", name: "docker", words: ["compose", "up", "-d"], assignments: {}, text: "docker compose up -d" },
  ]);
});

// I1.2: the name and the words of the assignment, with and without spaces, with `${...}`.
test("I1: the name and the words of a PowerShell environment assignment", () => {
  const cases = [
    ['$Env:docker_context="prod"', "$env:docker_context", ["=", "prod"]],
    ["$env:DOCKER_CONTEXT='prod'", "$env:docker_context", ["=", "prod"]],
    ['${env:DOCKER_HOST}="ssh://x"', "$env:docker_host", ["=", "ssh://x"]],
    ["$env:DOCKER_HOST=ssh://kn-app", "$env:docker_host", ["=", "ssh://kn-app"]],
  ];
  for (const [cmd, name, list] of cases) {
    const got = invocations(cmd, "PowerShell");
    assert.strictEqual(got[0].name, name, cmd);
    assert.deepStrictEqual(got[0].words, list, cmd);
  }
});

// I1.3: the right side of an assignment is a pipeline that PowerShell runs.
test("I1: the right side of a PowerShell assignment is a pipeline that runs", () => {
  for (const cmd of [
    "$out = git push origin main",
    "$out=git push",
    "$null = git push 2>&1",
    "$r = & git push",
    "$a = $b = git push",
    "$p = Start-Process git -ArgumentList push -PassThru",
  ]) {
    const list = invocations(cmd, "PowerShell");
    assert.ok(
      list.some((i) => i.name === "git" && i.words[0] === "push"),
      `${cmd} -> ${JSON.stringify(list)}`,
    );
  }
});

// I1.4 and I1.11: a long chain of assignments is unreadable, and the first element is the
// assignment itself.
test("I1: a chain of assignments too long is unreadable, not a crash", () => {
  const list = invocations("$a = $b = $c = $d = $e = git push", "PowerShell");
  assert.strictEqual(list[0].name, "$a");
  assert.ok(
    list.some((i) => i.unreadable === true && i.motivo === "demasiados niveles de envoltorio"),
    JSON.stringify(list),
  );
});

// I1.5: 200 000 assignments in one part stay linear.
test("I1: a megabyte of chained assignments stays under two seconds", () => {
  const big = "$a=".repeat(200000) + "git push";
  const t0 = Date.now();
  const list = invocations(big, "PowerShell");
  const ms = Date.now() - t0;
  assert.ok(list.length > 0);
  assert.ok(ms < 2000, `tardó ${ms} ms`);
});

// I1.6: a local docker socket without spaces is an assignment, not the command `docker.sock`.
test("I1: a local docker socket without spaces is an assignment", () => {
  const sock = invocations('$env:DOCKER_HOST="unix:///var/run/docker.sock"', "PowerShell");
  assert.strictEqual(sock[0].name, "$env:docker_host");
  assert.deepStrictEqual(sock[0].words, ["=", "unix:///var/run/docker.sock"]);
  const spaced = invocations('$env:FOO="a b"', "PowerShell");
  assert.strictEqual(spaced[0].name, "$env:foo");
  assert.deepStrictEqual(spaced[0].words, ["=", "a b"]);
});

// I1.7: inside `powershell -Command` the assignment reads the same.
test("I1: inside a -Command the assignment reads the same", () => {
  const list = invocations("powershell -Command \"$env:DOCKER_HOST='ssh://x'; docker ps\"");
  assert.deepStrictEqual(list.map((i) => i.name), ["$env:docker_host", "docker"]);
  assert.deepStrictEqual(list[0].words, ["=", "ssh://x"]);
});

// I1.8: the message of a commit on the right side is still one word.
test("I1: the commit message of a right side stays one word", () => {
  const git = invocations('$x = git commit -m "feat: push queue and rm -rf docs"', "PowerShell").find(
    (i) => i.name === "git",
  );
  assert.ok(git);
  assert.deepStrictEqual(git.words, ["commit", "-m", "feat: push queue and rm -rf docs"]);
  assert.strictEqual(git.text, 'git commit -m "feat: push queue and rm -rf docs"');
});

// I1.9: casts and indexes stay out of the name.
test("I1: casts and indexes stay out of the name", () => {
  const cast = invocations('[string]$env:DOCKER_HOST="ssh://x"', "PowerShell");
  assert.strictEqual(cast[0].name, "$env:docker_host");
  assert.deepStrictEqual(cast[0].words, ["=", "ssh://x"]);
  for (const cmd of ["[string]$h = git push", "$x[0] = git push"]) {
    assert.ok(
      invocations(cmd, "PowerShell").some((i) => i.name === "git" && i.words[0] === "push"),
      cmd,
    );
  }
});

// I1.10: the main fallback of phase 7 sees the git of the right side.
test("I1: the fallback for main sees the git of the right side", () => {
  const list = invocations("$x = git -C E:/r merge main", "PowerShell");
  const git = list.find((i) => i.name === "git");
  assert.ok(git, JSON.stringify(list));
  assert.deepStrictEqual(git.words, ["-C", "E:/r", "merge", "main"]);
});

// The right side is what runs, so its text is the text an authorization compares.
test("I1: the text of the right side is what runs", () => {
  const git = invocations("$out = git push origin feature", "PowerShell").find((i) => i.name === "git");
  assert.ok(git);
  assert.strictEqual(git.text, "git push origin feature");
});

// A nested assignment inside -Command exposes its git too, with no false unreadable.
test("I1: a nested assignment inside -Command exposes its git", () => {
  const list = invocations('powershell -Command "$a = $b = git status"');
  assert.ok(!list.some((i) => i.unreadable === true), JSON.stringify(list));
  assert.ok(
    list.some((i) => i.name === "git" && i.words.length === 1 && i.words[0] === "status"),
    JSON.stringify(list),
  );
});
