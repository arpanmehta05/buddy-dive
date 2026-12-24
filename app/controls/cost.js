// Decides whether a mistake would cost something. Local facts come first: the
// control's own name, the app in front and the key. A model can say that a step
// pays, sends or deletes, and that only ever adds a question. It can't remove one.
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
  run: ["run(?: (?:anyway|now|as administrator|this|file|program|command))?$"],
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
    "i agree",
    // Not “Accept all cookies”, which people see all day.
    "accept(?: and .*| (?:the )?(?:terms|conditions|agreement|license|licence|invitation).*)?$",
    "confirm$",
    "turn off(?:$| .*(?:firewall|protection|security|antivirus|defender|backup|two-factor|2fa))",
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
  /terminal|iterm|warp|ghostty|kitty|alacritty|wezterm|hyper|tabby|rio\b|^(?:cmd|powershell|pwsh|conhost|wsl|bash|putty|mintty|openconsole)(?:\.exe)?$|vscode|^code(?: - insiders)?(?:\.exe)?$|cursor|todesktop|windsurf|vscodium|zed|jetbrains|idea64|pycharm|webstorm/i;
// These paste with a right click, line breaks included.
const consoles =
  /windowsterminal|^(?:cmd|powershell|pwsh|conhost|wsl|bash|putty|mintty|openconsole)(?:\.exe)?$/i;
const messengers =
  /mobilesms|whatsapp|telegram|signal|slack|discord|teams|messenger|wechat|xinwechat|line\b|kakao|viber|skype|zoom|lark|feishu|dingtalk/i;
const mail = /apple\.mail|outlook|thunderbird|spark|airmail|olk(?:\.exe)?$/i;
const files = /apple\.finder|^explorer(?:\.exe)?$/i;

const editing =
  /^(?:shift\+)?(?:tab|escape|left|right|up|down|home|end|pageup|pagedown|backspace|[a-z0-9,./=[\]-])$/i;
const commands =
  /^(?:primary|ctrl|alt|shift)(?:\+(?:primary|ctrl|alt|shift))?\+(?:tab|left|right|up|down|home|end|pageup|pagedown|[a-z0-9,./=[\]-])$/i;

// What earlier steps of the same request mean for the next one: whether Tab
// moved to a control that nobody has looked at, the last key, and the text typed
// so far, in parts between clicks and shortcuts.
const nothing = { tabbed: false, chord: "", typed: [""] };
function remember({ tabbed, chord, typed }, { action, text }) {
  if (action === "type") {
    return {
      tabbed: tabbed || text.includes("\t"),
      chord: "",
      typed: [...typed.slice(0, -1), typed.at(-1) + text],
    };
  }
  if (action === "press") {
    chord = text.toLowerCase();
    const elsewhere = /^(?:tab|escape)$|(?:primary|ctrl|alt|meta)\+|\+tab$/;
    return {
      tabbed: tabbed || /^(?:shift\+)?tab$/.test(chord),
      chord,
      typed: elsewhere.test(chord) ? [...typed, ""] : typed,
    };
  }
  if (action.includes("click") || action === "open")
    return { tabbed: false, chord: "", typed: [...typed, ""] };
  return { tabbed, chord, typed };
}
// Once Return was really sent, the text before it no longer waits for one.
function entered(recent, { action, text }) {
  if (action === "type" && /[\r\n]/.test(text))
    return { ...recent, typed: [text.split(/[\r\n]/).at(-1)] };
  if (action === "press" && /(?:^|\+)enter$/i.test(text))
    return { ...recent, typed: [""] };
  return recent;
}
// An address can carry words from the screen to whoever owns it. Only a whole
// line counts, because with other words around it a browser searches instead.
function carries(text) {
  text = text.trim();
  if (!text || /\s/.test(text)) return false;
  const url = URL.parse(/^https?:/i.test(text) ? text : "https://" + text);
  return (
    !!url?.hostname.includes(".") &&
    (url.search.length > 1 || url.hash.length > 1 || url.pathname.length > 40)
  );
}
// Whether this step may open an address with data in it that was typed before.
function leaves(step, { typed } = nothing) {
  let end = "";
  if (step.action === "type") {
    if (!/[\r\n]/.test(step.text)) return false;
    end = step.text.split(/[\r\n]/, 1)[0];
  } else if (
    step.action !== "press" ||
    !/(?:^|\+)enter$|^ctrl\+[jmo]$/i.test(step.text)
  )
    return false;
  // It can come in parts, with a click in between.
  return typed.some((_, i) => carries(typed.slice(i).join("") + end));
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
    (ctrl && key === "e" && /^(?:ctrl|primary)\+x$/.test(before))
  );
}

// Return and Space press whatever is focused, so they need to know where.
function submits(step, app) {
  if (!app) return "unknown";
  if (terminals.test(app.id)) return "run";
  if (messengers.test(app.id)) return "send";
  return step.effect === "none" ? null : "unknown";
}
function key(step, app, platform, recent) {
  const chord = step.text.toLowerCase();
  if (chord === "enter" || chord === "space") return submits(step, app);
  const terminal = !!app && terminals.test(app.id);
  if (chord === "shift+enter") return terminal ? "run" : app ? null : "unknown";
  if (/\+enter$/.test(chord)) return terminal ? "run" : "send";
  if (endsLine(chord, recent, platform)) {
    if (!app) return "unknown";
    if (terminal) return "run";
    // On a Mac, every text box takes these for Return.
    if (/^ctrl\+[jm]$/.test(chord) && platform === "darwin")
      if (messengers.test(app.id)) return "send";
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
  if (!commands.test(chord)) return editing.test(chord) ? null : "unknown";
  // Match the held keys, without changing the chord shown or sent. Keep
  // unfamiliar combinations above on the stricter "unknown" review path.
  const modifiers = chord.split("+");
  const key = modifiers.pop();
  const ctrl = modifiers.includes("ctrl");
  const primary =
    modifiers.includes("primary") || (platform !== "darwin" && ctrl);
  if (
    key === "d" &&
    primary &&
    modifiers.includes("shift") &&
    mail.test(app?.id)
  )
    return "send";
  if (key === "v" && primary && modifiers.includes("alt")) return "move";
  // A pasted line break runs the command in front of it.
  if (
    key === "v" &&
    (primary || ctrl) &&
    !modifiers.includes("alt") &&
    (!app || terminals.test(app.id))
  )
    return app ? "run" : "unknown";
  return null;
}

function typing(step, app, platform, recent) {
  const { text } = step;
  // Control characters are keys too, and one of them can be Return.
  if (/[^\P{Cc}\t]/u.test(text)) return submits(step, app);
  // Zsh takes Escape and then “a” for Return.
  if (/^(?:escape|ctrl\+\[)$/.test(recent.chord) && /^a/i.test(text)) {
    if (!app) return "unknown";
    if (terminals.test(app.id)) return "run";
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
  if (leaves(step, recent)) found.push("send");
  return (
    order.find((kind) => found.includes(kind)) ||
    (found.includes("unknown") ? "unknown" : null)
  );
}

// A video playing on this computer could say “Allow”. Money, deletion, terminal
// commands and access need a hand. So does a click nobody can name, and an
// address that carries data.
function needsHand(step, kind, item, recent) {
  return (
    ["pay", "delete", "run", "agree", "unknown"].includes(kind) ||
    leaves(step, recent) ||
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
