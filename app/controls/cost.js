// Decides whether a mistake would cost something. Local facts come first: the
// control's own name, the app in front and the key. A model can say that a step
// pays, sends or deletes, and that only ever adds a question. It can't remove one.
const { isLoopback, isPrivateHost } = require("../gateway-url");
const declared = ["pay", "delete", "run", "send", "move", "agree"];
// The first match wins, so the most expensive reading is the one we ask about.
const order = ["pay", "delete", "run", "send", "record", "move", "agree"];
const effects = ["none", ...declared];

// Words on buttons. Latin words need a boundary, so “Bookmarks” isn’t “Book”.
// Scripts without spaces match anywhere in the name.
const latin = {
  pay: [
    "pay(?:ment)?",
    "buy",
    "purchase",
    "check ?out",
    "subscribe",
    "donate",
    "transfer",
    "withdraw",
    "bid",
    "book(?: (?:now|it|this|room|flight|ticket|table).*)?",
    "reserve",
    "order(?: now)?$",
    "(?:place|complete|submit|confirm) (?:your |my |the )?(?:order|booking|payment|purchase)",
    "pagar",
    "comprar",
    "payer",
    "acheter",
    "commander",
    "bezahlen",
    "kaufen",
    "kostenpflichtig",
    "paga",
    "acquista",
    "betalen",
    "kopen",
    "оплатить",
    "купить",
    "zapłać",
    "kup",
  ],
  delete: [
    "delete",
    "remove",
    "erase",
    "trash",
    "discard",
    "uninstall",
    "wipe",
    "destroy",
    "don[’']?t save",
    "clear (?:all|history|data)",
    "empty (?:trash|bin|recycle bin)",
    "(?:close|deactivate) account",
    "reset (?:all|everything|settings|device|this pc)",
    "format (?:disk|drive|card)",
    "eliminar",
    "borrar",
    "supprimer",
    "effacer",
    "löschen",
    "entfernen",
    "excluir",
    "apagar",
    "elimina",
    "verwijderen",
    "удалить",
    "usuń",
  ],
  run: [
    "run(?: (?:anyway|now|as admin(?:istrator)?|all|(?:(?:this|the) )?(?:file|script|macro|code|query|program|command|installer))?)?$",
    "run this$",
    "execute(?: .*)?$",
  ],
  send: [
    "send",
    "post",
    "publish",
    "share",
    "submit",
    "tweet",
    "invite",
    "enviar",
    "publicar",
    "compartir",
    "compartilhar",
    "envoyer",
    "publier",
    "partager",
    "senden",
    "veröffentlichen",
    "teilen",
    "invia",
    "pubblica",
    "condividi",
    "verzenden",
    "delen",
    "отправить",
    "опубликовать",
    "wyślij",
  ],
  move: ["move", "rename", "new folder with selection", "replace"],
  agree: [
    "allow",
    "authori[sz]e",
    "approve",
    "grant",
    "install",
    "sign(?: (?:now|here|document))?$",
    "deploy",
    "merge",
    "agree(?:,? (?:and|&|to|with) .*)?$",
    // Not “Accept all cookies”, which people see all day.
    "accept(?:,? (?:and|&) .*| (?:all )?(?:(?:the|these|our) )?(?:terms|conditions|agreement|license|licence|invitation).*)?$",
    "confirm$",
    "(?:open|keep|continue|proceed) anyway",
    "enable (?:macros|content)$",
    "(?:turn off|switch off|disable|deactivate)(?:$| .*(?:firewall|protection|security|antivirus|defender|smartscreen|gatekeeper|backup|encryption|two-factor|2fa|mfa|verification|authentication))",
  ],
};
const unspaced = {
  pay: /支付|付款|购买|購買|下单|下單|订购|訂購|結帳|结账|結賬|購入|注文|支払|予約する|결제|구매|주문|지불|ادفع|شراء|دفع|भुगतान|खरीद/u,
  delete:
    /删除|刪除|移除|清空|卸载|解除安裝|削除|消去|ゴミ箱|삭제|제거|비우기|حذف|हटाएं|मिटाएं/u,
  send: /发送|發送|傳送|发布|發佈|發布|分享|提交|送信|投稿|共有|公開|보내기|전송|게시|공유|제출|إرسال|نشر|مشاركة|भेजें|साझा/u,
  move: /移动|移動|重命名|重新命名|名前を変更|이동|이름 변경/u,
  agree:
    /授权|授權|允许|允許|批准|安装|安裝|許可|承認|インストール|허용|승인|설치/u,
};
const patterns = Object.entries(latin).map(([kind, words]) => [
  kind,
  RegExp(
    "(?<![\\p{L}\\p{N}])(?:" + words.join("|") + ")(?![\\p{L}\\p{N}])",
    "iu",
  ),
]);
// These look expensive but only open a page or sort a list. Whatever comes after
// them still counts, as in “Shared – delete all”.
const harmless =
  /^(?:orders|order (?:by|history)|run history|posts$|bookings$|payments?$|shared|move (?:up|down))(?![\p{L}\p{N}])/iu;
function named(name) {
  name = name?.replace(harmless, "");
  if (!name) return null;
  for (const [kind, pattern] of patterns)
    if (pattern.test(name) || unspaced[kind]?.test(name)) return kind;
  return null;
}

// Matched against a Mac bundle ID or a Windows program name.
const terminals =
  /terminal|iterm|termius|securecrt|mobaxterm|conemu|cmder|warp|ghostty|kitty|alacritty|wezterm|hyper|tabby|rio\b|^(?:cmd|powershell|pwsh|conhost|wsl|bash|putty|mintty|openconsole)(?:\.exe)?$|vscode|^code(?: - insiders)?(?:\.exe)?$|cursor|todesktop|windsurf|vscodium|zed|jetbrains|idea64|pycharm|webstorm/i;
// These paste with a right click, line breaks included.
const consoles =
  /windowsterminal|^(?:cmd|powershell|pwsh|conhost|wsl|bash|putty|mintty|openconsole)(?:\.exe)?$/i;
const messengers =
  /mobilesms|whatsapp|telegram|signal|slack|discord|teams|messenger|wechat|xinwechat|line\b|kakao|viber|skype|zoom|lark|feishu|dingtalk/i;
const mail = /apple\.mail|outlook|thunderbird|spark|airmail|olk(?:\.exe)?$/i;
const files = /apple\.finder|^explorer(?:\.exe)?$/i;
// Return after typing here searches, or starts a line. Everywhere else it could
// start a program, as in a launcher, the address box of a file manager or a
// remote computer, so an app that isn't listed asks.
const writing =
  /^(?!.*remote).*(?:chrome|chromium|firefox|safari|msedge|microsoft\.edge|brave|opera|vivaldi|browser\b|zen\b|mozilla|librewolf|duckduckgo|winword|microsoft\.word|excel|powerpnt|powerpoint|onenote|iwork|soffice|libreoffice|textedit|notepad|apple\.(?:mail|notes|reminders|ical|music|maps|podcasts|tv|appstore|ibooksx|addressbook|preferences|systempreferences)|outlook|olk(?:\.exe)?$|thunderbird|spark|airmail|notion|obsidian|evernote|bear\b|todoist|spotify|figma|miro|linear|photos|calendar|calculator|wordpad|acrobat|apple\.preview|systemsettings)/i;

const editing =
  /^(?:shift\+)?(?:tab|escape|left|right|up|down|home|end|pageup|pagedown|backspace|[a-z0-9,./=[\]-])$/i;
const commands =
  /^(?:primary|ctrl|alt|shift)(?:\+(?:primary|ctrl|alt|shift))?\+(?:tab|left|right|up|down|home|end|pageup|pagedown|[a-z0-9,./=[\]-])$/i;
// The keys that no usual shell takes for “run this line”. People set up their
// shells in too many ways to list the keys that do, so all others ask.
const moves = "left|right|up|down|home|end|pageup|pagedown";
const safeInShell = RegExp(
  "^(?:(?:shift\\+)?(?:tab|" +
    moves +
    ")|escape|backspace|(?:primary|ctrl)\\+(?:shift\\+)?(?:tab|" +
    moves +
    ")|alt\\+(?:left|right|tab)|(?:primary|ctrl)\\+[abcefghiklnpqrstuwxyz0-9/=-]|(?:primary|ctrl)\\+shift\\+[acefghiklnprstuwxyz])$",
);
// Opens a box that starts programs: Win+R, Spotlight, the Start menu.
const launches =
  /(?:^|\+)meta\+|^(?:primary|alt|ctrl)\+space$|^ctrl\+escape$|^primary\+escape$/;
const pastes = /^(?:(?:primary|ctrl)\+(?:shift\+|alt\+)*v|shift\+insert)$/;

// What earlier steps of the same request mean for the next one:
// - tabbed: Tab or an arrow moved to a control that nobody has looked at
// - chord: the last key, and escaped: whether that was Escape
// - typed: the text so far, in parts between clicks, shortcuts and lines
// - moved: the cursor isn't at the end of that text any more
// - pasted: something that nobody here has seen is part of it
// - launcher: a box that starts programs was opened
// - address: a file manager's address box was
const nothing = {
  tabbed: false,
  chord: "",
  escaped: false,
  typed: [""],
  moved: false,
  pasted: false,
  launcher: false,
  address: false,
};
// The character that a key types by itself. With Shift, what a digit or a sign
// becomes depends on the keyboard, so take the one that matters most.
function character(chord) {
  if (chord === "space") return " ";
  const [, shift, key] = /^(shift\+)?([a-z0-9,./=[\]-])$/.exec(chord) ?? [];
  return shift && /[^a-z]/.test(key) ? "?" : (key ?? "");
}
const wrote = ({ typed, pasted }) => pasted || typed.some(Boolean);
function remember(recent, { action, text }) {
  const { tabbed, typed } = recent;
  if (action === "type") {
    return {
      ...recent,
      tabbed: tabbed || text.includes("\t"),
      chord: "",
      escaped: false,
      typed: [
        ...typed.slice(0, -1),
        ...(typed.at(-1) + text).split(/[\t\r\n]/),
      ],
    };
  }
  if (action === "press") {
    const chord = text.toLowerCase();
    const elsewhere = /^(?:tab|escape)$|(?:primary|ctrl|alt|meta)\+|\+tab$/;
    const next = {
      ...recent,
      tabbed:
        tabbed || RegExp("^(?:shift\\+)?(?:tab|" + moves + ")$").test(chord),
      chord,
      escaped: /^(?:escape|(?:ctrl|primary)\+\[)$/.test(chord),
      launcher: recent.launcher || launches.test(chord),
      address:
        recent.address ||
        /^(?:(?:primary|ctrl)\+l|alt\+d|primary\+shift\+g|shift\+primary\+g)$/.test(
          chord,
        ),
      pasted: recent.pasted || pastes.test(chord),
      moved:
        recent.moved ||
        (wrote(recent) &&
          RegExp("(?:^|\\+)(?:delete|" + moves + ")$").test(chord)),
      typed: elsewhere.test(chord) ? [...typed, ""] : typed,
    };
    const before = typed.slice(0, -1);
    if (chord === "backspace")
      next.typed = [...before, typed.at(-1).slice(0, -1)];
    else if (character(chord))
      next.typed = [...before, typed.at(-1) + character(chord)];
    return next;
  }
  // A click doesn't end what Escape or Ctrl+X began in a shell.
  if (action.includes("click") || action === "open")
    return { ...recent, tabbed: false, typed: [...typed, ""] };
  return recent;
}
// Once Return was really sent, the text before it no longer waits for one.
function entered(recent, { action, text }) {
  const rest = { ...recent, moved: false, pasted: false, address: false };
  if (action === "type" && /[\r\n]/.test(text))
    return { ...rest, typed: [text.split(/[\r\n]/).at(-1)] };
  if (action === "press" && /(?:^|\+)enter$/i.test(text))
    return { ...rest, launcher: false, typed: [""] };
  return recent;
}
// An address can carry words from the screen to whoever owns it, in any part of
// it. Only the name of a site is free, such as example.com or mail.example.com.
const prefixes =
  /^(?:www|m|mail|docs|drive|maps|calendar|meet|chat|web|app|apps|my|en|de|fr|es|it|pt|ja|ko|zh|news|support|help|login|account|accounts|store|shop|music|photos|translate|developer|developers|dev|blog|forum|community|status|old|play|tv|cloud|console|portal|online|learn|about)$/;
const lookup = /^(?:co|com|org|net|gov|gob|edu|ac|or|ne|go|gouv)$/;
function plainSite(hostname) {
  const labels = hostname.replace(/\.$/, "").toLowerCase().split(".");
  // The owner's part: example.com, or example.co.uk.
  const own =
    labels.length > 2 &&
    labels.at(-1).length === 2 &&
    lookup.test(labels.at(-2))
      ? 3
      : 2;
  return labels
    .slice(0, -own)
    .every((label, _, { length }) => length === 1 && prefixes.test(label));
}
function carries(text) {
  text = text.trim();
  if (!text) return false;
  // Runs a script, starts another app or opens a file share.
  if (
    /^(?:javascript|vbscript|data|blob|view-source|shell|search-ms|ms-[\w-]+):\S/i.test(
      text,
    )
  )
    return true;
  if (/^\\\\/.test(text)) return true;
  const scheme = /^([a-z][\w+.-]*):[\\/]{2}/i.exec(text)?.[1].toLowerCase();
  if (scheme && !/^https?$/.test(scheme))
    return !/^(?:about|chrome|edge)$/.test(scheme);
  const named = /^https?:/i.test(text);
  // A browser takes a space after the host for part of the address too. With
  // other words before it, it searches instead.
  const url = URL.parse(named ? text : "https://" + text.replace(/^\/+/, ""));
  if (!url) return false;
  const { hostname, username, password, port, pathname, search, hash } = url;
  if (isLoopback(hostname)) return false;
  // “3.5/7” isn't an address, and neither is “and/or”.
  const numbers = /^[\d.]+$/.test(text.split(/[/?#:@]/, 1)[0]);
  if (!named && !/^\[/.test(hostname)) {
    if (!hostname.replace(/\.$/, "").includes(".")) return false;
    if (numbers && !/^\d+(?:\.\d+){3}(?:[/?#:]|$)/.test(text)) return false;
    // An email address on its own.
    if (username && !password && pathname === "/" && !search && !hash)
      return false;
  }
  if (username || password || port || search || hash || pathname !== "/")
    return true;
  if (/^\[|^[\d.]+$/.test(hostname)) return !isPrivateHost(hostname);
  return hostname.includes(".") && !plainSite(hostname);
}
// Whether anything typed could be an address once it was edited or pasted into.
const maybeAddress =
  /[\p{L}\p{N}-][.\u3002\uff0e\uff61][\p{L}\p{N}]|:[\\/]{2}/u;
function couldCarry({ typed, moved, pasted }) {
  return (
    // It can come in parts, with a click in between.
    typed.some((_, i) => carries(typed.slice(i).join(""))) ||
    ((moved || pasted) && maybeAddress.test(typed.join("")))
  );
}
// Whether this step may open an address with data in it that was typed before.
function leaves(step, recent = nothing, item) {
  if (step.action === "type") {
    // Each line is sent on its own, and the first one ends what was there.
    const lines = step.text.split(/[\r\n]/).slice(0, -1);
    return lines.some((line, i) =>
      couldCarry(
        remember(i ? nothing : recent, { action: "type", text: line }),
      ),
    );
  }
  if (step.action === "press")
    return (
      /(?:^|\+)enter$|^ctrl\+[jmo]$/i.test(step.text) && couldCarry(recent)
    );
  // The suggestion below an address bar opens it like Return does. Only right
  // after typing, or every later click would ask.
  if (/^(?:double_)?click$/.test(step.action) && recent.typed.at(-1)) {
    const go = !item || /^(?:go|open|visit)\b|[/?#]/i.test(item.name);
    return go && couldCarry(recent);
  }
  return false;
}
// Keys that a shell takes for Return, whatever else is held with them.
function endsLine(chord, { chord: before }, platform) {
  const held = chord.split("+");
  const key = held.pop();
  const ctrl =
    held.includes("ctrl") ||
    (platform !== "darwin" && held.includes("primary"));
  return (
    (ctrl && ["j", "m", "o"].includes(key)) ||
    (held.includes("alt") && key === "a") ||
    // Opens an editor, and runs what it saves.
    (ctrl && key === "e" && /^(?:ctrl|primary)\+(?:shift\+)?x$/.test(before))
  );
}

// Whether Return could start a program with what was typed.
function starts(app, recent) {
  return (
    recent.launcher ||
    (files.test(app.id) && recent.address) ||
    (wrote(recent) && !writing.test(app.id))
  );
}
// Return and Space press whatever is focused, so they need to know where.
function submits(step, app, recent) {
  if (!app) return "unknown";
  if (terminals.test(app.id)) return "run";
  if (messengers.test(app.id) && !recent.launcher) return "send";
  if (step.text !== "space" && starts(app, recent))
    // Finder has no address box of its own, so this renames something. In
    // Explorer, it could also be the address box or the Run box.
    return app.id === "com.apple.finder" && !recent.launcher && !recent.address
      ? "unknown"
      : "run";
  return step.effect === "none" ? null : "unknown";
}
function key(step, app, platform, recent) {
  const chord = step.text.toLowerCase();
  if (chord === "enter" || chord === "space") return submits(step, app, recent);
  const terminal = !!app && terminals.test(app.id);
  const runs = terminal || (!!app && starts(app, recent));
  if (chord === "shift+enter")
    return !app ? "unknown" : runs && !messengers.test(app.id) ? "run" : null;
  if (/\+enter$/.test(chord))
    return runs && !messengers.test(app?.id) ? "run" : "send";
  if (endsLine(chord, recent, platform)) {
    if (!app) return "unknown";
    if (terminal) return "run";
    // On a Mac, every text box takes these for Return.
    if (/^ctrl\+[jm]$/.test(chord) && platform === "darwin")
      return submits(step, app, recent);
  }
  // Opens a terminal on many Linux desktops.
  if (
    platform === "linux" &&
    /^(?=.*(?:ctrl|primary))(?=.*alt).*\+t$/.test(chord)
  )
    return "unknown";
  if (/(?:^|\+)(?:delete|backspace)$/.test(chord)) {
    if (chord === "backspace") return null;
    if (
      chord === "delete" &&
      (platform === "darwin" || (app && !files.test(app.id)))
    )
      return null;
    return "delete";
  }
  // Also where the app is unknown, because that could be a terminal.
  if (!app || terminal) {
    // A single character is text, except after Escape.
    if (character(chord))
      return typing({ text: character(chord) }, app, platform, recent);
    if (!safeInShell.test(chord)) return terminal ? "run" : "unknown";
  }
  if (!commands.test(chord)) return editing.test(chord) ? null : "unknown";
  // Match the held keys, without changing the chord shown or sent. Keep
  // unfamiliar combinations above on the stricter "unknown" review path.
  const modifiers = chord.split("+");
  const key = modifiers.pop();
  const primary =
    modifiers.includes("primary") ||
    (platform !== "darwin" && modifiers.includes("ctrl"));
  if (
    key === "d" &&
    primary &&
    modifiers.includes("shift") &&
    mail.test(app?.id)
  )
    return "send";
  if (key === "v" && primary && modifiers.includes("alt")) return "move";
  return null;
}

function typing(step, app, platform, recent) {
  const { text } = step;
  // Control characters are keys too, and one of them can be Return.
  if (/[^\P{Cc}\t]/u.test(text))
    return submits(step, app, remember(recent, step));
  // After Escape a shell takes letters for commands. In zsh, “a” is Return.
  if (recent.escaped) {
    if (!app && /^a/i.test(text)) return "unknown";
    if (app && terminals.test(app.id)) return "run";
  }
  // Typed as real keys, a space presses the button that has the keyboard.
  if (/^ +$/.test(text)) return "unknown";
  if (platform !== "linux") return null;
  return /\t.* /.test(text) || (recent.tabbed && text.includes(" "))
    ? "unknown"
    : null;
}

// Returns why this step could cost something, or null if it couldn't. `blind`
// means that no button's name can be read on this desktop.
function cost(
  step,
  {
    item,
    app,
    platform = process.platform,
    recent = nothing,
    blind = false,
  } = {},
) {
  const found = [];
  const { action } = step;
  if (action === "record") found.push("record");
  if (declared.includes(step.effect)) found.push(step.effect);
  if (action === "click" || action === "double_click") {
    const kind = named(item?.name);
    if (kind) found.push(kind);
    // Nothing on this computer or in the request says what this click does.
    else if (!item && (blind || step.effect !== "none")) found.push("unknown");
  }
  if (action === "right_click" && platform === "win32")
    if (consoles.test(app?.id)) found.push("run");
  if (action === "press") found.push(key(step, app, platform, recent));
  if (action === "type") found.push(typing(step, app, platform, recent));
  if (leaves(step, recent, item)) found.push("send");
  return (
    order.find((kind) => found.includes(kind)) ||
    (found.includes("unknown") ? "unknown" : null)
  );
}

// A video playing on this computer could say “Allow”. Money, deletion, terminal
// commands and access need a hand. So does a click nobody can name, and an
// address that carries data.
function needsHand(step, kind, item, recent, app) {
  return (
    // Without knowing the app, a key that sends could also run something.
    (["press", "type"].includes(step.action) && !app && kind !== null) ||
    ["pay", "delete", "run", "agree", "unknown"].includes(kind) ||
    leaves(step, recent, item) ||
    (step.action.includes("click") && !item)
  );
}
module.exports = {
  cost,
  effects,
  named,
  needsHand,
  nothing,
  remember,
  entered,
};
