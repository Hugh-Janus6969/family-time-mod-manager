// Mods Menu: adds a "Mods" button to Family Time's main menu book and a page listing installed mods.
// Shipped with Family Time Mod Manager. The manager writes mods.txt next to this plugin on every Apply/Play.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using BepInEx;
using BepInEx.Configuration;
using BepInEx.Logging;
using HarmonyLib;
using TMPro;
using UnityEngine;
using UnityEngine.Events;
using UnityEngine.EventSystems;
using UnityEngine.UI;

namespace FamilyTimeModsMenu
{
    [BepInPlugin(Guid, "Mods Menu", Version)]
    public class ModsMenuPlugin : BaseUnityPlugin
    {
        public const string Guid = "com.arklo.familytime.modsmenu";
        public const string Version = "1.0.0";

        internal static ManualLogSource Log;
        internal static ConfigEntry<bool> DumpLayout;
        internal static ConfigEntry<int> SampleMods;
        internal static ConfigEntry<int> SampleButtons;
        internal static string PluginDir;

        private void Awake()
        {
            Log = Logger;
            PluginDir = Path.GetDirectoryName(Info.Location);
            DumpLayout = Config.Bind("Debug", "DumpMenuLayout", false,
                "Write the main menu's layout to the BepInEx log (for troubleshooting).");
            SampleMods = Config.Bind("Debug", "SampleModCount", 0,
                "Show this many made-up mods instead of the real list (for testing the Mods page layout). 0 = off.");
            SampleButtons = Config.Bind("Debug", "SampleMenuButtonCount", 0,
                "Add this many made-up buttons to the main menu (for testing the scrolling Table of Contents). 0 = off.");
            for (int i = 1; i <= SampleButtons.Value; i++)
            {
                int n = i;
                MainMenuButtons.Add("sample-" + n, "Sample Button " + n, () => Log.LogInfo($"Sample Button {n} clicked"), 500 + n);
            }
            new Harmony(Guid).PatchAll(typeof(ModsMenuPlugin).Assembly);
            Log.LogInfo($"Mods Menu {Version} loaded; {ModList.Load().Count} mod(s) listed.");
        }
    }

    /// <summary>
    /// Add your own buttons to the game's main menu (the book's Table of Contents).
    /// Buttons are copies of the game's own, so they match its font and style, and are placed above
    /// "Quit Game". When there are more buttons than fit on the page, the list scrolls.
    /// <code>
    /// // In your plugin (add [BepInDependency("com.arklo.familytime.modsmenu")]):
    /// MainMenuButtons.Add("mymod.multiplayer", () => "Multiplayer", OpenLobby,
    ///     visible: () => MainMenuButtons.InTitleScreen);
    /// </code>
    /// </summary>
    public static class MainMenuButtons
    {
        /// <summary>Order of the built-in Mods button. Lower numbers come first; everything sits above Quit Game.</summary>
        public const int ModsButtonOrder = 900;

        internal sealed class Entry
        {
            public string Id;
            public Func<string> Label;
            public Action OnClick;
            public int Order;
            public Func<bool> Visible;
        }

        internal static readonly List<Entry> Entries = new List<Entry>();
        internal static event Action Changed;

        /// <summary>
        /// Add (or replace) a main menu button.
        /// </summary>
        /// <param name="id">Unique id, e.g. "yourmod.multiplayer". Adding the same id again replaces the button.</param>
        /// <param name="label">Text on the button. Called again when the game's language changes.</param>
        /// <param name="onClick">What the button does.</param>
        /// <param name="order">Position: lower comes first. The Mods button is 900; default 500 puts yours above it.</param>
        /// <param name="visible">Optional: return false to hide the button (checked each time the menu opens).</param>
        public static void Add(string id, Func<string> label, Action onClick, int order = 500, Func<bool> visible = null)
        {
            if (string.IsNullOrEmpty(id)) throw new ArgumentException("id is required", nameof(id));
            if (label == null) throw new ArgumentNullException(nameof(label));
            Entries.RemoveAll(e => e.Id == id);
            Entries.Add(new Entry { Id = id, Label = label, OnClick = onClick, Order = order, Visible = visible });
            Changed?.Invoke();
        }

        /// <summary>Add (or replace) a main menu button with fixed text.</summary>
        public static void Add(string id, string label, Action onClick, int order = 500, Func<bool> visible = null)
            => Add(id, () => label, onClick, order, visible);

        /// <summary>Remove a button you added. Returns false if there was none with that id.</summary>
        public static bool Remove(string id)
        {
            bool removed = Entries.RemoveAll(e => e.Id == id) > 0;
            if (removed) Changed?.Invoke();
            return removed;
        }

        /// <summary>True on the title screen's book; false in the pause menu during play.</summary>
        public static bool InTitleScreen
        {
            get
            {
                try
                {
                    var session = AccessTools.Property(typeof(family.GameSession), "Instance")?.GetValue(null, null);
                    if (session == null) return true;
                    var state = AccessTools.Property(session.GetType(), "State")?.GetValue(session, null);
                    return state != null && Convert.ToInt32(state) <= 2; // PreparingTitle, Title, Menu
                }
                catch { return true; }
            }
        }
    }

    /// <summary>One installed mod, as written by the manager.</summary>
    internal sealed class ModInfo
    {
        public string Name, Version, Author, Type, Description;
    }

    internal static class ModList
    {
        // Format (UTF-8): one mod per line, fields separated by tabs:
        // name \t version \t author \t type \t description   (\t, \n and \\ escaped as \\t, \\n, \\\\)
        private static readonly string[] SampleNames =
        {
            "Pirate Speak", "Bigger Cauldron", "Cozy Cottage Pack", "Night Owl", "Spanish Fixes", "Faster Fishing",
            "Autumn Forever", "Pup Names Plus", "Quiet Mornings", "Rope Physics Tweaks",
            "Extra Long Name For Testing The Tag Width Limit", "Lore Book Collection", "Harvest Moon Festival", "Better Storage",
        };

        public static List<ModInfo> Load()
        {
            var list = new List<ModInfo>();
            int samples = ModsMenuPlugin.SampleMods != null ? ModsMenuPlugin.SampleMods.Value : 0;
            if (samples > 0)
            {
                for (int i = 0; i < samples; i++)
                    list.Add(new ModInfo
                    {
                        Name = i == samples - 1 ? $"Sample {i + 1} (last)" : SampleNames[i % SampleNames.Length],
                        Version = $"1.{i}.0", Author = "Sample", Type = i % 3 == 0 ? "Language" : i % 3 == 1 ? "Plugin" : "Files",
                        Description = $"Made-up mod number {i + 1} of {samples}, shown because Debug.SampleModCount is set.",
                    });
                return list;
            }
            try
            {
                var file = Path.Combine(ModsMenuPlugin.PluginDir ?? "", "mods.txt");
                if (!File.Exists(file)) return list;
                foreach (var raw in File.ReadAllLines(file, Encoding.UTF8))
                {
                    if (string.IsNullOrEmpty(raw) || raw.StartsWith("#")) continue;
                    var f = raw.Split('\t').Select(Unescape).ToArray();
                    list.Add(new ModInfo
                    {
                        Name = f.Length > 0 ? f[0] : "?",
                        Version = f.Length > 1 ? f[1] : "",
                        Author = f.Length > 2 ? f[2] : "",
                        Type = f.Length > 3 ? f[3] : "",
                        Description = f.Length > 4 ? f[4] : "",
                    });
                }
            }
            catch (Exception e) { ModsMenuPlugin.Log?.LogError("Couldn't read mods.txt: " + e); }
            return list;
        }

        private static string Unescape(string s)
        {
            var sb = new StringBuilder(s.Length);
            for (int i = 0; i < s.Length; i++)
            {
                if (s[i] == '\\' && i + 1 < s.Length)
                {
                    char n = s[++i];
                    sb.Append(n == 't' ? '\t' : n == 'n' ? '\n' : n);
                }
                else sb.Append(s[i]);
            }
            return sb.ToString();
        }
    }

    /// <summary>Small per-language strings. Uses the game's own language setting.</summary>
    internal static class Strings
    {
        private static readonly Dictionary<string, string[]> Table = new Dictionary<string, string[]>
        {
            //               Mods         "{0} installed"            none                                    by
            { "english",   new[] { "Mods",     "{0} mod(s) installed",       "No mods are turned on.",                 "by" } },
            { "brazilian", new[] { "Mods",     "{0} mod(s) instalado(s)",    "Nenhum mod está ativado.",               "por" } },
            { "french",    new[] { "Mods",     "{0} mod(s) installé(s)",     "Aucun mod n'est activé.",                "par" } },
            { "german",    new[] { "Mods",     "{0} Mod(s) installiert",     "Keine Mods aktiviert.",                  "von" } },
            { "italian",   new[] { "Mod",      "{0} mod installate",         "Nessuna mod attiva.",                    "di" } },
            { "japanese",  new[] { "MOD",      "{0}個のMODを導入中",          "有効なMODはありません。",                 "作者:" } },
            { "polish",    new[] { "Mody",     "Zainstalowane mody: {0}",    "Żaden mod nie jest włączony.",           "autor:" } },
            { "russian",   new[] { "Моды",     "Установлено модов: {0}",     "Нет включённых модов.",                  "автор:" } },
            { "schinese",  new[] { "模组",      "已安装 {0} 个模组",           "没有启用任何模组。",                      "作者:" } },
            { "spanish",   new[] { "Mods",     "{0} mod(s) instalado(s)",    "No hay mods activados.",                 "por" } },
            { "turkish",   new[] { "Modlar",   "{0} mod yüklü",              "Etkin mod yok.",                         "yapımcı:" } },
        };

        private static string[] Current
        {
            get
            {
                string lang = null;
                try { lang = family.Localization.Language; } catch { }
                string[] row;
                return lang != null && Table.TryGetValue(lang.ToLowerInvariant(), out row) ? row : Table["english"];
            }
        }

        public static string Mods => Current[0];
        public static string Installed(int n) => string.Format(Current[1], n);
        public static string None => Current[2];
        public static string By => Current[3];

        /// <summary>A term from the game's own language files (e.g. "back"), with an English fallback.</summary>
        public static string Game(string term, string fallback)
        {
            try { string v; if (family.Localization.TryGet(term, out v) && !string.IsNullOrEmpty(v)) return v; } catch { }
            return fallback;
        }
    }

    /// <summary>Keeps a label showing our text (the game's TranslateTerm still handles fonts per language).</summary>
    internal sealed class FixedLabel : MonoBehaviour
    {
        public Func<string> Text;
        private TMP_Text _tmp;
        private int _revision = int.MinValue;
        private string _want;

        private void LateUpdate()
        {
            if (_tmp == null) _tmp = GetComponent<TMP_Text>();
            if (_tmp == null || Text == null) return;
            int rev = 0;
            try { rev = family.Localization.Revision; } catch { }
            if (rev != _revision || _want == null) { _revision = rev; _want = Text(); }
            if (_tmp.text != _want) _tmp.text = _want;
        }
    }

    [HarmonyPatch(typeof(GAT.PauseMenuBook), "Awake")]
    internal static class PauseMenuBookAwakePatch
    {
        private static void Postfix(GAT.PauseMenuBook __instance)
        {
            try { ModsMenu.Install(__instance); }
            catch (Exception e) { ModsMenuPlugin.Log.LogError("Couldn't add the Mods button: " + e); }
        }
    }

    /// <summary>The book's page arrows (and anything else calling NextPage/PrevPage) flip the Mods list.</summary>
    [HarmonyPatch(typeof(GAT.PauseMenuBook), "NextPage")]
    internal static class NextPagePatch
    {
        private static bool Prefix(GAT.PauseMenuBook __instance)
        {
            var cur = Traverse.Create(__instance).Field("_currentPage").GetValue<GameObject>();
            if (!ModsMenu.IsModsPage(cur)) return true;
            ModsMenu.Flip(cur, +1);
            return false;
        }
    }

    [HarmonyPatch(typeof(GAT.PauseMenuBook), "PrevPage")]
    internal static class PrevPagePatch
    {
        private static bool Prefix(GAT.PauseMenuBook __instance)
        {
            var cur = Traverse.Create(__instance).Field("_currentPage").GetValue<GameObject>();
            if (!ModsMenu.IsModsPage(cur)) return true;
            ModsMenu.Flip(cur, -1);
            return false;
        }
    }

    /// <summary>ShowPage hides the arrows on non-tutorial pages; put them back when the Mods page needs them.</summary>
    [HarmonyPatch(typeof(GAT.PauseMenuBook), "ShowPage")]
    internal static class ShowPagePatch
    {
        private static void Postfix(GAT.PauseMenuBook __instance, UnityEngine.GameObject page)
        {
            if (ModsMenu.IsModsPage(page)) ModsMenu.UpdateArrows(page);
            else if (page != null && page == Traverse.Create(__instance).Field("mainMenu").GetValue<GameObject>()) ModsMenu.OnMenuShown(__instance);
        }
    }

    /// <summary>Re-check extra buttons (visibility, scrolling) each time the book opens.</summary>
    [HarmonyPatch(typeof(GAT.PauseMenuBook), "Open")]
    internal static class OpenPatch
    {
        private static void Postfix(GAT.PauseMenuBook __instance) => ModsMenu.OnMenuShown(__instance);
    }

    /// <summary>
    /// Scrolling for the Table of Contents once it has more buttons than fit: the buttons move into a
    /// clipped list with a scroll bar in the book's ink colour and up/down arrows made from the book's
    /// own page arrow. Also scrolls with the mouse wheel and follows keyboard/gamepad focus.
    /// </summary>
    internal sealed class TocScroller : MonoBehaviour, IScrollHandler
    {
        private static readonly Color Ink = new Color(0.567f, 0.430f, 0.197f, 1f);

        private RectTransform _viewport, _content;
        private Scrollbar _bar;
        private GameObject _up, _down;
        private float _step = 145f, _pos;
        private bool _settingBar;
        private GameObject _lastSelected;

        private float Max => _content == null || _viewport == null ? 0f : Mathf.Max(0f, _content.rect.height - _viewport.rect.height);

        public static TocScroller Build(GAT.PauseMenuBook book, RectTransform page, Button template)
        {
            LayoutRebuilder.ForceRebuildLayoutImmediate(page);
            var vlg = page.GetComponent<VerticalLayoutGroup>();
            float spacing = vlg != null ? vlg.spacing : 20f;
            int padL = vlg != null ? vlg.padding.left : 0, padR = vlg != null ? vlg.padding.right : 0;
            float bottomMargin = Mathf.Max(vlg != null ? vlg.padding.bottom : 0, 40f);
            const float barSpace = 70f;

            // Lowest point of the page title ("Table of Contents"), in the page's own coordinates.
            float titleBottom = page.rect.yMax - 160f;
            var title = page.Find("Title") as RectTransform;
            if (title != null)
            {
                var corners = new Vector3[4];
                title.GetWorldCorners(corners);
                titleBottom = Mathf.Min(page.InverseTransformPoint(corners[0]).y, page.InverseTransformPoint(corners[1]).y);
            }
            if (vlg != null) vlg.enabled = false; // the title stays exactly where the layout put it

            float top = titleBottom - Mathf.Max(spacing, 24f); // same gap the layout left under the title

            // Viewport (clips the list) + content (keeps the game's spacing/alignment).
            var vpGo = new GameObject("FTMM_TocViewport", typeof(RectTransform), typeof(RectMask2D), typeof(Image));
            vpGo.layer = page.gameObject.layer;
            var vp = (RectTransform)vpGo.transform;
            vp.SetParent(page, false);
            vp.anchorMin = Vector2.zero; vp.anchorMax = Vector2.one; vp.pivot = new Vector2(0.5f, 1f);
            vp.offsetMin = new Vector2(padL + barSpace * 0.5f, bottomMargin);
            vp.offsetMax = new Vector2(-(padR + barSpace), -(page.rect.yMax - top));
            vpGo.GetComponent<Image>().color = new Color(0, 0, 0, 0); // invisible; receives the mouse wheel

            var cGo = new GameObject("FTMM_TocList", typeof(RectTransform), typeof(VerticalLayoutGroup), typeof(ContentSizeFitter));
            cGo.layer = vpGo.layer;
            var content = (RectTransform)cGo.transform;
            content.SetParent(vp, false);
            content.anchorMin = new Vector2(0, 1); content.anchorMax = new Vector2(1, 1); content.pivot = new Vector2(0.5f, 1);
            content.anchoredPosition = Vector2.zero; content.sizeDelta = Vector2.zero;
            var cl = cGo.GetComponent<VerticalLayoutGroup>();
            cl.spacing = spacing;
            cl.childAlignment = vlg != null ? vlg.childAlignment : TextAnchor.UpperCenter;
            cl.childControlWidth = vlg == null || vlg.childControlWidth;
            cl.childControlHeight = vlg == null || vlg.childControlHeight;
            cl.childForceExpandWidth = vlg != null && vlg.childForceExpandWidth;
            cl.childForceExpandHeight = false;
            cGo.GetComponent<ContentSizeFitter>().verticalFit = ContentSizeFitter.FitMode.PreferredSize;

            // Move every button (in order) from the page into the list; the title stays on the page.
            var moving = new List<Transform>();
            for (int i = 0; i < page.childCount; i++)
            {
                var c = page.GetChild(i);
                if (c != vp && c.GetComponent<Selectable>() != null) moving.Add(c);
            }
            foreach (var c in moving) c.SetParent(content, false);

            var sc = vpGo.AddComponent<TocScroller>();
            sc._viewport = vp; sc._content = content;
            sc._step = ((RectTransform)template.transform).rect.height + spacing;

            // Scroll bar: a thin ink track with a darker handle, between the two arrows.
            const float arrowSpace = 70f;
            var trackGo = new GameObject("FTMM_TocScrollbar", typeof(RectTransform), typeof(Image), typeof(Scrollbar));
            trackGo.layer = vpGo.layer;
            var track = (RectTransform)trackGo.transform;
            track.SetParent(page, false);
            track.anchorMin = new Vector2(1, 0); track.anchorMax = new Vector2(1, 1); track.pivot = new Vector2(0.5f, 0.5f);
            track.offsetMin = new Vector2(-(padR + barSpace * 0.5f) - 9f, bottomMargin + arrowSpace);
            track.offsetMax = new Vector2(-(padR + barSpace * 0.5f) + 9f, -(page.rect.yMax - top) - arrowSpace);
            trackGo.GetComponent<Image>().color = new Color(Ink.r, Ink.g, Ink.b, 0.35f);

            var areaGo = new GameObject("Sliding Area", typeof(RectTransform));
            areaGo.layer = vpGo.layer;
            var area = (RectTransform)areaGo.transform;
            area.SetParent(track, false);
            area.anchorMin = Vector2.zero; area.anchorMax = Vector2.one; area.offsetMin = area.offsetMax = Vector2.zero;
            var handleGo = new GameObject("Handle", typeof(RectTransform), typeof(Image));
            handleGo.layer = vpGo.layer;
            var handle = (RectTransform)handleGo.transform;
            handle.SetParent(area, false);
            handle.offsetMin = handle.offsetMax = Vector2.zero;
            var handleImg = handleGo.GetComponent<Image>();
            handleImg.color = new Color(Ink.r * 0.7f, Ink.g * 0.7f, Ink.b * 0.7f, 1f); // darker ink, like the selected tags

            var bar = trackGo.GetComponent<Scrollbar>();
            bar.handleRect = handle; bar.targetGraphic = handleImg;
            bar.direction = Scrollbar.Direction.TopToBottom;
            var nav = bar.navigation; nav.mode = Navigation.Mode.None; bar.navigation = nav; // keep gamepad focus on buttons
            bar.onValueChanged.AddListener(v => { if (!sc._settingBar) sc.SetPos(v * sc.Max); });
            sc._bar = bar;
            RaiseAboveBook(trackGo);

            // Up/down arrows: the book's own page arrow, turned.
            var arrow = Traverse.Create(book).Field("backPageButton").GetValue<GameObject>();
            float barX = -(padR + barSpace * 0.5f);
            sc._up = MakeArrow(arrow, page, "FTMM_TocUp", -90f, new Vector2(1, 1), new Vector2(barX, -(page.rect.yMax - top) - arrowSpace * 0.5f), () => sc.Step(-1));
            sc._down = MakeArrow(arrow, page, "FTMM_TocDown", 90f, new Vector2(1, 0), new Vector2(barX, bottomMargin + arrowSpace * 0.5f), () => sc.Step(+1));

            sc.Refresh();
            return sc;
        }

        private static GameObject MakeArrow(GameObject original, RectTransform page, string name, float angle, Vector2 anchor, Vector2 pos, UnityAction onClick)
        {
            if (original == null) return null;
            bool wasActive = original.activeSelf;
            var go = UnityEngine.Object.Instantiate(original, page, false);
            original.SetActive(wasActive);
            go.name = name;
            var rt = (RectTransform)go.transform;
            rt.anchorMin = rt.anchorMax = anchor; rt.pivot = new Vector2(0.5f, 0.5f);
            rt.anchoredPosition = pos;
            rt.localRotation = Quaternion.Euler(0, 0, angle);
            rt.localScale = Vector3.one * 0.75f;
            var b = go.GetComponent<Button>() ?? go.GetComponentInChildren<Button>(true);
            if (b != null)
            {
                b.onClick = new Button.ButtonClickedEvent(); b.onClick.AddListener(onClick);
                var nav = b.navigation; nav.mode = Navigation.Mode.None; b.navigation = nav;
            }
            RaiseAboveBook(go);
            go.SetActive(true);
            return go;
        }

        /// <summary>The book lays invisible panels over the top of the page; give a control its own sorting layer so it can be clicked.</summary>
        private static void RaiseAboveBook(GameObject go)
        {
            var canvas = go.GetComponent<Canvas>() ?? go.AddComponent<Canvas>();
            canvas.overrideSorting = true;
            canvas.sortingOrder = 500;
            if (go.GetComponent<GraphicRaycaster>() == null) go.AddComponent<GraphicRaycaster>();
        }

        /// <summary>Recalculate after buttons were added, removed, shown or hidden.</summary>
        public void Refresh()
        {
            if (_content == null) return;
            LayoutRebuilder.ForceRebuildLayoutImmediate(_content);
            bool overflow = Max > 0.5f;
            if (_bar != null)
            {
                _bar.gameObject.SetActive(overflow);
                _bar.size = Mathf.Clamp(_viewport.rect.height / Mathf.Max(1f, _content.rect.height), 0.1f, 1f);
            }
            SetPos(_pos);
        }

        public void Step(int direction) => SetPos(_pos + direction * _step);

        public void OnScroll(PointerEventData eventData) => SetPos(_pos - eventData.scrollDelta.y * _step * 0.5f);

        private void SetPos(float p)
        {
            float max = Max;
            _pos = Mathf.Clamp(p, 0f, max);
            if (_content != null) _content.anchoredPosition = new Vector2(_content.anchoredPosition.x, _pos);
            if (_bar != null) { _settingBar = true; _bar.value = max > 0 ? _pos / max : 0f; _settingBar = false; }
            // Like the book's page arrows: only shown when there is somewhere to go.
            if (_up != null) _up.SetActive(_pos > 0.5f);
            if (_down != null) _down.SetActive(_pos < max - 0.5f);
        }

        private void Update()
        {
            // Keyboard/gamepad: keep the focused button in view.
            var es = EventSystem.current;
            var sel = es != null ? es.currentSelectedGameObject : null;
            if (sel == null || sel == _lastSelected) return;
            _lastSelected = sel;
            if (!sel.transform.IsChildOf(_content)) return;
            var rt = sel.transform as RectTransform;
            if (rt == null) return;
            var corners = new Vector3[4];
            rt.GetWorldCorners(corners);
            float minY = float.MaxValue, maxY = float.MinValue;
            foreach (var c in corners) { var l = _viewport.InverseTransformPoint(c); minY = Mathf.Min(minY, l.y); maxY = Mathf.Max(maxY, l.y); }
            var r = _viewport.rect;
            if (minY < r.yMin) SetPos(_pos + (r.yMin - minY));
            else if (maxY > r.yMax) SetPos(_pos - (maxY - r.yMax));
        }
    }

    /// <summary>Gamepad shoulder buttons and Page Up/Down turn the Mods list, like the game's tutorial pages.</summary>
    internal sealed class SpreadPager : MonoBehaviour
    {
        public GAT.PauseMenuBook Book;

        private void Update()
        {
            if (Book == null) return;
            int dir = 0;
            try
            {
                var pad = UnityEngine.InputSystem.Gamepad.current;
                if (pad != null)
                {
                    if (pad.leftShoulder.wasPressedThisFrame) dir = -1;
                    else if (pad.rightShoulder.wasPressedThisFrame) dir = +1;
                }
                var kb = UnityEngine.InputSystem.Keyboard.current;
                if (dir == 0 && kb != null)
                {
                    if (kb.pageUpKey.wasPressedThisFrame) dir = -1;
                    else if (kb.pageDownKey.wasPressedThisFrame) dir = +1;
                }
            }
            catch { return; }
            if (dir != 0) ModsMenu.Flip(gameObject, dir);
        }
    }

    internal static class ModsMenu
    {
        private static readonly MethodInfo ShowPageMethod = AccessTools.Method(typeof(GAT.PauseMenuBook), "ShowPage");
        private static readonly MethodInfo AddMenuPageMethod = AccessTools.Method(typeof(GAT.PauseMenuBook), "AddMenuPage");

        /// <summary>Everything we track for one book's Table of Contents.</summary>
        private sealed class TocState
        {
            public GAT.PauseMenuBook Book;
            public GameObject MainMenu;
            public RectTransform RightPage;
            public Button Template, Quit, ModsButton;
            public readonly Dictionary<string, Button> Extras = new Dictionary<string, Button>();
            public TocScroller Scroller;
        }

        private static readonly List<TocState> Tocs = new List<TocState>();
        private static bool _listening;

        public static void Install(GAT.PauseMenuBook book)
        {
            var mainMenu = Traverse.Create(book).Field("mainMenu").GetValue<GameObject>();
            if (mainMenu == null) { ModsMenuPlugin.Log.LogWarning("No main menu page found."); return; }
            if (Tocs.Any(t => t.Book == book)) return;

            if (ModsMenuPlugin.DumpLayout.Value) Dump(mainMenu.transform, 0);

            var buttons = mainMenu.GetComponentsInChildren<Button>(true);
            Func<string, Button> ByMethod = m => buttons.FirstOrDefault(b => PersistentMethods(b).Contains(m));
            var template = ByMethod("Controls") ?? ByMethod("Graphics") ?? ByMethod("SaveLoad") ?? buttons.FirstOrDefault();
            var quit = ByMethod("QuitGame");
            if (template == null) { ModsMenuPlugin.Log.LogWarning("No menu button to copy."); return; }

            var page = BuildPage(book, mainMenu, template);
            var modsButton = CloneButton(template, "FTMM_ModsButton", () => Strings.Mods, () => Show(book, page));
            Place(modsButton, template, quit);
            AddToExplicitOrder(mainMenu, modsButton, quit);

            var toc = new TocState
            {
                Book = book, MainMenu = mainMenu, Template = template, Quit = quit, ModsButton = modsButton,
                RightPage = modsButton.transform.parent as RectTransform,
            };
            Tocs.Add(toc);
            if (!_listening) { MainMenuButtons.Changed += SyncAll; _listening = true; }
            Sync(toc);
            ModsMenuPlugin.Log.LogInfo($"Added the Mods button to the main menu ({MainMenuButtons.Entries.Count} extra button(s) from other mods).");
        }

        private static void SyncAll()
        {
            Tocs.RemoveAll(t => t.Book == null);
            foreach (var t in Tocs) { try { Sync(t); } catch (Exception e) { ModsMenuPlugin.Log.LogError(e); } }
        }

        /// <summary>The book is opening or returning to the Table of Contents: re-check visibility and scrolling.</summary>
        internal static void OnMenuShown(GAT.PauseMenuBook book)
        {
            var toc = Tocs.FirstOrDefault(t => t.Book == book);
            if (toc != null) { try { Sync(toc); } catch (Exception e) { ModsMenuPlugin.Log.LogError(e); } }
        }

        /// <summary>Create/remove/order/show buttons registered through MainMenuButtons, then fit them on the page.</summary>
        private static void Sync(TocState toc)
        {
            if (toc.ModsButton == null) return;
            var parent = toc.ModsButton.transform.parent; // Right Page, or the scrolling list once it exists

            foreach (var id in toc.Extras.Keys.ToList())
                if (!MainMenuButtons.Entries.Any(e => e.Id == id))
                {
                    if (toc.Extras[id] != null) UnityEngine.Object.Destroy(toc.Extras[id].gameObject);
                    toc.Extras.Remove(id);
                }

            foreach (var e in MainMenuButtons.Entries)
            {
                Button b;
                if (!toc.Extras.TryGetValue(e.Id, out b) || b == null)
                {
                    var entry = e;
                    b = CloneButton(toc.Template, "FTMM_Button_" + e.Id, () => SafeLabel(entry), () =>
                    {
                        try { entry.OnClick?.Invoke(); }
                        catch (Exception ex) { ModsMenuPlugin.Log.LogError($"Menu button '{entry.Id}' failed: {ex}"); }
                    });
                    b.transform.SetParent(parent, false);
                    toc.Extras[e.Id] = b;
                }
                bool show = true;
                try { show = e.Visible == null || e.Visible(); } catch { }
                b.gameObject.SetActive(show);
            }

            // Order: extra buttons by Order, with Mods at ModsButtonOrder, all directly above Quit Game.
            var ordered = MainMenuButtons.Entries.Select(e => new KeyValuePair<int, Button>(e.Order, toc.Extras[e.Id]))
                .Concat(new[] { new KeyValuePair<int, Button>(MainMenuButtons.ModsButtonOrder, toc.ModsButton) })
                .OrderBy(kv => kv.Key).Select(kv => kv.Value).ToList();
            bool quitHere = toc.Quit != null && toc.Quit.transform.parent == parent;
            foreach (var b in ordered)
            {
                b.transform.SetParent(parent, false);
                // Move to the end first (below Quit), then to Quit's index: that always lands directly above
                // Quit, so the buttons end up in order with Quit Game last.
                b.transform.SetAsLastSibling();
                if (quitHere) b.transform.SetSiblingIndex(toc.Quit.transform.GetSiblingIndex());
            }

            foreach (var b in toc.Extras.Values) AddToExplicitOrder(toc.MainMenu, b, toc.Quit);
            FitTableOfContents(toc);
        }

        private static string SafeLabel(MainMenuButtons.Entry e)
        {
            try { return e.Label() ?? e.Id; } catch { return e.Id; }
        }

        /// <summary>If the buttons no longer fit on the page, turn the list into a scrolling one (once).</summary>
        private static void FitTableOfContents(TocState toc)
        {
            if (toc.Scroller != null) { toc.Scroller.Refresh(); return; }
            var page = toc.RightPage;
            if (page == null) return;
            LayoutRebuilder.ForceRebuildLayoutImmediate(page);
            float needed = LayoutUtility.GetPreferredHeight(page);
            if (needed <= page.rect.height + 0.5f) return;
            toc.Scroller = TocScroller.Build(toc.Book, page, toc.Template);
            ModsMenuPlugin.Log.LogInfo($"Table of Contents needs {needed:0} of {page.rect.height:0} px: scrolling enabled.");
        }

        /// <summary>
        /// Names of the methods a button calls, as set up in the game's scene. Read from Unity's serialized
        /// data because the game's stripped UnityEngine has no GetPersistentMethodName().
        /// </summary>
        private static IEnumerable<string> PersistentMethods(Button b)
        {
            var names = new List<string>();
            try
            {
                var calls = Traverse.Create(b.onClick).Field("m_PersistentCalls").Field("m_Calls").GetValue() as System.Collections.IEnumerable;
                if (calls != null)
                    foreach (var call in calls)
                    {
                        var n = Traverse.Create(call).Field("m_MethodName").GetValue<string>();
                        if (!string.IsNullOrEmpty(n)) names.Add(n);
                    }
            }
            catch (Exception e) { ModsMenuPlugin.Log.LogDebug("Couldn't read button actions: " + e.Message); }
            return names;
        }

        /// <summary>Copy an existing button (same font, sprites, sounds, hover effects) and give it our label and action.</summary>
        private static Button CloneButton(Button template, string name, Func<string> label, UnityAction onClick)
        {
            var go = UnityEngine.Object.Instantiate(template.gameObject, template.transform.parent, false);
            go.name = name;
            go.SetActive(true);
            var b = go.GetComponent<Button>();
            b.onClick = new Button.ButtonClickedEvent(); // drops the template's inspector-assigned action
            b.onClick.AddListener(onClick);
            foreach (var tmp in go.GetComponentsInChildren<TMP_Text>(true))
            {
                tmp.text = label();
                tmp.gameObject.AddComponent<FixedLabel>().Text = label;
            }
            return b;
        }

        /// <summary>Put the new button just before "Quit" (or after the template), matching the menu's spacing.</summary>
        private static void Place(Button button, Button template, Button before)
        {
            var parent = button.transform.parent;
            bool laidOut = parent.GetComponent<LayoutGroup>() != null;
            var anchor = before != null && before.transform.parent == parent ? before : null;

            if (laidOut)
            {
                button.transform.SetSiblingIndex(anchor != null ? anchor.transform.GetSiblingIndex() : template.transform.GetSiblingIndex() + 1);
                LayoutRebuilder.ForceRebuildLayoutImmediate((RectTransform)parent);
                return;
            }

            // Hand-placed buttons: work out the vertical step between neighbours and shift the ones below down.
            var rt = (RectTransform)button.transform;
            var siblings = parent.GetComponentsInChildren<Button>(true)
                .Where(b => b != button && b.transform.parent == parent && b.gameObject.activeSelf)
                .Select(b => (RectTransform)b.transform)
                .OrderByDescending(r => r.anchoredPosition.y).ToList();
            float step = 0f;
            var gaps = new List<float>();
            for (int i = 1; i < siblings.Count; i++)
            {
                float g = siblings[i - 1].anchoredPosition.y - siblings[i].anchoredPosition.y;
                if (g > 1f) gaps.Add(g);
            }
            if (gaps.Count > 0) { gaps.Sort(); step = gaps[gaps.Count / 2]; }
            if (step <= 0f) step = rt.rect.height * 1.1f;

            if (anchor != null)
            {
                var a = (RectTransform)anchor.transform;
                rt.anchoredPosition = a.anchoredPosition;
                foreach (var s in siblings.Where(s => s.anchoredPosition.y <= a.anchoredPosition.y + 0.5f))
                    s.anchoredPosition -= new Vector2(0f, step);
                button.transform.SetSiblingIndex(anchor.transform.GetSiblingIndex());
            }
            else
            {
                var lowest = siblings.Count > 0 ? siblings.Last() : (RectTransform)template.transform;
                rt.anchoredPosition = lowest.anchoredPosition - new Vector2(0f, step);
            }
        }

        /// <summary>Menus with an explicit gamepad order need the new button added to it.</summary>
        private static void AddToExplicitOrder(GameObject mainMenu, Button button, Button before)
        {
            var mp = mainMenu.GetComponentInParent<family.MenuPage>(true) ?? mainMenu.GetComponentInChildren<family.MenuPage>(true);
            if (mp == null) return;
            var t = Traverse.Create(mp).Field("explicitOrder");
            var order = t.GetValue<Selectable[]>();
            if (order == null || order.Length == 0) return;
            var list = order.ToList();
            if (list.Contains(button)) return;
            int idx = before != null ? list.IndexOf(before) : -1;
            if (idx < 0) list.Add(button); else list.Insert(idx, button);
            t.SetValue(list.ToArray());
        }

        // ---------------------------------------------------------------- page

        /// <summary>Everything the Mods page needs at runtime.</summary>
        private sealed class PageRefs
        {
            public GAT.PauseMenuBook Book;
            public GameObject Page;
            public RectTransform ListContent;
            public Button EntryTemplate;
            public TMP_Text EmptyText, DetailTitle, DetailMeta, DetailBody;
            public TMP_Text PageLabel;
            public GameObject PrevArrow, NextArrow;   // copies of the book's page arrows, on top of the Mods page
            public readonly List<Button> Entries = new List<Button>();
            public List<ModInfo> Mods = new List<ModInfo>();
            public int Selected;      // index into Mods
            public int PageIndex;     // which spread of the list is showing
            public int PageSize = 6;  // tags per spread
            public int PageCount => Mathf.Max(1, (Mods.Count + PageSize - 1) / PageSize);
        }

        internal static bool IsModsPage(GameObject page) => page != null && Pages.ContainsKey(page);

        private static readonly Dictionary<GameObject, PageRefs> Pages = new Dictionary<GameObject, PageRefs>();
        private static readonly Dictionary<Image, Color> BaseColors = new Dictionary<Image, Color>();

        /// <summary>
        /// A two-page spread built from the main menu's own pieces, laid out like the Table of Contents:
        /// left page = heading + mods as tag buttons, right page = the selected mod's details + Back.
        /// </summary>
        private static GameObject BuildPage(GAT.PauseMenuBook book, GameObject mainMenu, Button template)
        {
            var mrt = (RectTransform)mainMenu.transform;
            var page = new GameObject("FTMM_ModsPage", typeof(RectTransform));
            page.layer = mainMenu.layer;
            var prt = (RectTransform)page.transform;
            prt.SetParent(mrt.parent, false);
            CopyRect(mrt, prt);
            page.transform.SetSiblingIndex(mainMenu.transform.GetSiblingIndex() + 1);

            var srcLeft = mainMenu.transform.Find("Left Page") as RectTransform;
            var srcRight = mainMenu.transform.Find("Right Page") as RectTransform;
            var heading = srcRight != null ? srcRight.Find("Title")?.GetComponent<TMP_Text>() : null;
            var caption = srcLeft != null ? srcLeft.Find("Caption")?.GetComponent<TMP_Text>() : null;
            var buttonLabel = template.GetComponentInChildren<TMP_Text>(true);
            if (heading == null) heading = FindHeading(mainMenu, buttonLabel) ?? buttonLabel;
            if (caption == null) caption = heading;

            var left = MakePage(prt, srcLeft, "Left Page", new Vector2(0, 1));
            var right = MakePage(prt, srcRight, "Right Page", new Vector2(1, 1));
            float w = left.rect.width > 1 ? left.rect.width : mrt.rect.width / 2f;
            float h = left.rect.height > 1 ? left.rect.height : mrt.rect.height;

            var refs = new PageRefs { Book = book, Page = page, EntryTemplate = template };

            // Left page: heading, count, scrolling list of tag buttons.
            var title = CloneText(heading, left, "FTMM_Title", () => Strings.Mods);
            Place(title, w, 112.5f, w * 0.85f, heading.rectTransform.rect.height);
            var count = CloneText(caption, left, "FTMM_Count", () => Strings.Installed(ModList.Load().Count));
            Place(count, w, 190f, w * 0.85f, caption.fontSize * 1.3f);
            count.fontSize = caption.fontSize * 0.85f; count.enableAutoSizing = false;

            // The list: a fixed number of tags per spread, flipped with the book's own page arrows.
            float listTop = 240f, listBottom = 140f, spacing = 12f;
            float tagH = ((RectTransform)template.transform).rect.height;
            refs.PageSize = Mathf.Max(1, Mathf.FloorToInt((h - listTop - listBottom + spacing) / (tagH + spacing)));

            var content = new GameObject("FTMM_List", typeof(RectTransform), typeof(VerticalLayoutGroup));
            content.layer = page.layer;
            var crt = (RectTransform)content.transform;
            crt.SetParent(left, false);
            crt.anchorMin = crt.anchorMax = new Vector2(0, 1); crt.pivot = new Vector2(0.5f, 1);
            crt.anchoredPosition = new Vector2(w / 2f, -listTop);
            crt.sizeDelta = new Vector2(w * 0.9f, h - listTop - listBottom);
            var vlg = content.GetComponent<VerticalLayoutGroup>();
            vlg.childAlignment = TextAnchor.UpperCenter;
            vlg.childControlWidth = true; vlg.childControlHeight = true;
            vlg.childForceExpandWidth = false; vlg.childForceExpandHeight = false;
            vlg.spacing = spacing;
            refs.ListContent = crt;

            refs.PageLabel = CloneText(caption, left, "FTMM_PageLabel", null);
            Place(refs.PageLabel, w, h - listBottom / 2f - 10f, w * 0.5f, caption.fontSize * 1.3f);
            refs.PageLabel.fontSize = caption.fontSize * 0.8f; refs.PageLabel.enableAutoSizing = false;

            refs.EmptyText = CloneText(caption, left, "FTMM_Empty", () => Strings.None);
            Place(refs.EmptyText, w, listTop + 40f, w * 0.8f, caption.fontSize * 2.5f);

            // Right page: selected mod's details, then Back where "Quit Game" sits.
            refs.DetailTitle = CloneText(heading, right, "FTMM_DetailTitle", null);
            Place(refs.DetailTitle, w, 112.5f, w * 0.85f, heading.rectTransform.rect.height);
            refs.DetailTitle.enableAutoSizing = true;
            refs.DetailTitle.fontSizeMax = heading.fontSize; refs.DetailTitle.fontSizeMin = heading.fontSize * 0.5f;
            refs.DetailTitle.overflowMode = TextOverflowModes.Ellipsis;

            refs.DetailMeta = CloneText(caption, right, "FTMM_DetailMeta", null);
            Place(refs.DetailMeta, w, 200f, w * 0.85f, caption.fontSize * 1.4f);
            refs.DetailMeta.fontSize = caption.fontSize * 0.8f; refs.DetailMeta.enableAutoSizing = false;
            refs.DetailMeta.overflowMode = TextOverflowModes.Ellipsis;

            refs.DetailBody = CloneText(caption, right, "FTMM_DetailBody", null);
            float bodyTop = 290f, bodyBottom = 220f;
            var brt0 = refs.DetailBody.rectTransform;
            brt0.anchorMin = brt0.anchorMax = new Vector2(0, 1); brt0.pivot = new Vector2(0.5f, 1);
            brt0.anchoredPosition = new Vector2(w / 2f, -bodyTop);
            brt0.sizeDelta = new Vector2(w * 0.8f, h - bodyTop - bodyBottom);
            refs.DetailBody.alignment = TextAlignmentOptions.Top;
            refs.DetailBody.enableAutoSizing = true;
            refs.DetailBody.fontSizeMax = caption.fontSize; refs.DetailBody.fontSizeMin = caption.fontSize * 0.6f;
            refs.DetailBody.textWrappingMode = TextWrappingModes.Normal;
            refs.DetailBody.overflowMode = TextOverflowModes.Ellipsis;

            var back = CloneButton(template, "FTMM_Back", () => Strings.Game("back", "Back"), () => book.Back());
            back.transform.SetParent(right, false);
            var brt = (RectTransform)back.transform;
            brt.anchorMin = brt.anchorMax = new Vector2(0, 1); brt.pivot = new Vector2(0.5f, 0.5f);
            var hlg = back.GetComponent<HorizontalLayoutGroup>();
            float backW = hlg != null ? Mathf.Max(LayoutUtility.GetPreferredWidth(brt), 200f) : ((RectTransform)template.transform).rect.width;
            brt.sizeDelta = new Vector2(backW, ((RectTransform)template.transform).rect.height);
            brt.anchoredPosition = new Vector2(w / 2f, -(h - 147f)); // same height as "Quit Game"

            // Copies of the book's own page arrows, placed exactly over them and on top of this page
            // (something in the book's corner can cover the originals).
            var bt = Traverse.Create(book);
            refs.PrevArrow = CopyArrow(bt.Field("backPageButton").GetValue<GameObject>(), prt, "FTMM_PrevArrow", () => Flip(page, -1));
            refs.NextArrow = CopyArrow(bt.Field("nextPageButton").GetValue<GameObject>(), prt, "FTMM_NextArrow", () => Flip(page, +1));

            page.AddComponent<SpreadPager>().Book = book;
            page.SetActive(false);
            Pages[page] = refs;
            try { AddMenuPageMethod?.Invoke(null, new object[] { page }); }
            catch (Exception e) { ModsMenuPlugin.Log.LogWarning("Gamepad navigation for the Mods page unavailable: " + e.Message); }
            return page;
        }

        private static RectTransform MakePage(RectTransform parent, RectTransform source, string name, Vector2 fallbackAnchor)
        {
            var go = new GameObject(name, typeof(RectTransform));
            go.layer = parent.gameObject.layer;
            var rt = (RectTransform)go.transform;
            rt.SetParent(parent, false);
            if (source != null) CopyRect(source, rt);
            else
            {
                rt.anchorMin = rt.anchorMax = fallbackAnchor; rt.pivot = fallbackAnchor;
                rt.sizeDelta = new Vector2(parent.rect.width / 2f, parent.rect.height); rt.anchoredPosition = Vector2.zero;
            }
            return rt;
        }

        private static void CopyRect(RectTransform from, RectTransform to)
        {
            to.anchorMin = from.anchorMin; to.anchorMax = from.anchorMax; to.pivot = from.pivot;
            to.anchoredPosition = from.anchoredPosition; to.sizeDelta = from.sizeDelta;
            to.localScale = from.localScale; to.localRotation = from.localRotation;
        }

        /// <summary>Centre a text horizontally on a page, `top` pixels from the top.</summary>
        private static void Place(TMP_Text t, float pageWidth, float centerFromTop, float width, float height)
        {
            var rt = t.rectTransform;
            rt.anchorMin = rt.anchorMax = new Vector2(0, 1); rt.pivot = new Vector2(0.5f, 0.5f);
            rt.anchoredPosition = new Vector2(pageWidth / 2f, -centerFromTop);
            rt.sizeDelta = new Vector2(width, height);
            t.alignment = TextAlignmentOptions.Center;
        }

        private static void Show(GAT.PauseMenuBook book, GameObject page)
        {
            Refresh(page);
            ShowPageMethod.Invoke(book, new object[] { page });
        }

        private static void Refresh(GameObject page)
        {
            PageRefs refs;
            if (!Pages.TryGetValue(page, out refs)) return;
            refs.Mods = ModList.Load();
            refs.Selected = Mathf.Clamp(refs.Selected, 0, Mathf.Max(0, refs.Mods.Count - 1));
            refs.PageIndex = refs.Mods.Count == 0 ? 0 : refs.Selected / refs.PageSize;
            refs.EmptyText.gameObject.SetActive(refs.Mods.Count == 0);
            BuildSpread(refs);
        }

        /// <summary>Show the tags for the current spread and the selected mod's details.</summary>
        private static void BuildSpread(PageRefs refs)
        {
            foreach (var b in refs.Entries) if (b != null) { b.gameObject.SetActive(false); UnityEngine.Object.Destroy(b.gameObject); }
            refs.Entries.Clear();

            int first = refs.PageIndex * refs.PageSize;
            int last = Mathf.Min(refs.Mods.Count, first + refs.PageSize);
            for (int i = first; i < last; i++)
            {
                int index = i;
                var m = refs.Mods[i];
                var name = m.Name.Length > 26 ? m.Name.Substring(0, 25) + "…" : m.Name;
                var b = CloneButton(refs.EntryTemplate, "FTMM_Mod_" + i, () => name, () => Select(refs, index));
                b.transform.SetParent(refs.ListContent, false);
                refs.Entries.Add(b);
            }
            LayoutRebuilder.ForceRebuildLayoutImmediate(refs.ListContent);
            refs.PageLabel.text = refs.PageCount > 1 ? $"{refs.PageIndex + 1} / {refs.PageCount}" : "";
            Select(refs, refs.Mods.Count == 0 ? -1 : Mathf.Clamp(refs.Selected, first, Mathf.Max(first, last - 1)));
            UpdateArrows(refs);
        }

        /// <summary>Turn to the next/previous spread of the list. Returns false if there's nowhere to go.</summary>
        internal static bool Flip(GameObject page, int direction)
        {
            PageRefs refs;
            if (!Pages.TryGetValue(page, out refs)) return false;
            int target = Mathf.Clamp(refs.PageIndex + direction, 0, refs.PageCount - 1);
            if (target == refs.PageIndex) return false;
            refs.PageIndex = target;
            refs.Selected = target * refs.PageSize;
            BuildSpread(refs);
            PlayPageFlip(refs.Book);
            return true;
        }

        /// <summary>The book's own page arrows: shown only when there is a spread in that direction.</summary>
        private static void UpdateArrows(PageRefs refs)
        {
            // The book's originals stay hidden on this page (ShowPage already hides them); our copies take over.
            var t = Traverse.Create(refs.Book);
            var back = t.Field("backPageButton").GetValue<GameObject>();
            var next = t.Field("nextPageButton").GetValue<GameObject>();
            if (refs.PrevArrow != null) { refs.PrevArrow.SetActive(refs.PageIndex > 0); if (back != null) back.SetActive(false); }
            else if (back != null) back.SetActive(refs.PageIndex > 0);
            if (refs.NextArrow != null) { refs.NextArrow.SetActive(refs.PageIndex < refs.PageCount - 1); if (next != null) next.SetActive(false); }
            else if (next != null) next.SetActive(refs.PageIndex < refs.PageCount - 1);
        }

        /// <summary>Copy one of the book's arrow buttons onto the Mods page, same look and spot, our action.</summary>
        private static GameObject CopyArrow(GameObject original, RectTransform page, string name, UnityAction onClick)
        {
            if (original == null) return null;
            var button = original.GetComponent<Button>();
            ModsMenuPlugin.Log.LogDebug($"{original.name} calls: {(button != null ? string.Join(",", PersistentMethods(button).ToArray()) : "(no Button)")}");
            bool wasActive = original.activeSelf;
            var copy = UnityEngine.Object.Instantiate(original, original.transform.parent, false);
            original.SetActive(wasActive);
            copy.name = name;
            copy.transform.SetParent(page, true); // keep its exact on-screen spot
            copy.transform.SetAsLastSibling();
            var b = copy.GetComponent<Button>() ?? copy.GetComponentInChildren<Button>(true);
            if (b != null) { b.onClick = new Button.ButtonClickedEvent(); b.onClick.AddListener(onClick); }
            // Own sorting layer above the rest of the book, for both drawing and clicks.
            var canvas = copy.GetComponent<Canvas>() ?? copy.AddComponent<Canvas>();
            canvas.overrideSorting = true;
            canvas.sortingOrder = 500;
            if (copy.GetComponent<GraphicRaycaster>() == null) copy.AddComponent<GraphicRaycaster>();
            copy.SetActive(false);
            return copy;
        }

        internal static void UpdateArrows(GameObject page)
        {
            PageRefs refs;
            if (Pages.TryGetValue(page, out refs)) UpdateArrows(refs);
        }

        /// <summary>Same sound the book makes when it turns a page.</summary>
        private static void PlayPageFlip(GAT.PauseMenuBook book)
        {
            try
            {
                var clip = Traverse.Create(book).Field("pageFlip").GetValue();
                var sm = AccessTools.Method(typeof(GAT.World), "get_soundManager")?.Invoke(null, null);
                if (clip == null || sm == null) return;
                AccessTools.Method(sm.GetType(), "PlayOneShot")?.Invoke(sm, new object[] { clip, 0.5f });
            }
            catch (Exception e) { ModsMenuPlugin.Log.LogDebug("Page flip sound unavailable: " + e.Message); }
        }

        private static void Select(PageRefs refs, int index)
        {
            var mods = refs.Mods;
            refs.Selected = Mathf.Max(index, 0);
            int first = refs.PageIndex * refs.PageSize;
            for (int i = 0; i < refs.Entries.Count; i++)
            {
                var img = refs.Entries[i].GetComponent<Image>();
                if (img == null) continue;
                Color baseColor;
                if (!BaseColors.TryGetValue(img, out baseColor)) BaseColors[img] = baseColor = img.color;
                // The selected tag is a shade darker, like ink pressed into the page.
                img.color = first + i == index ? new Color(baseColor.r * 0.72f, baseColor.g * 0.72f, baseColor.b * 0.72f, baseColor.a) : baseColor;
            }
            if (index < 0 || index >= mods.Count)
            {
                refs.DetailTitle.text = ""; refs.DetailMeta.text = ""; refs.DetailBody.text = "";
                return;
            }
            var m = mods[index];
            refs.DetailTitle.text = m.Name;
            var meta = new List<string>();
            if (!string.IsNullOrEmpty(m.Version)) meta.Add("v" + m.Version);
            if (!string.IsNullOrEmpty(m.Author)) meta.Add($"{Strings.By} {m.Author}");
            if (!string.IsNullOrEmpty(m.Type)) meta.Add(m.Type);
            refs.DetailMeta.text = string.Join("  ·  ", meta.ToArray());
            refs.DetailBody.text = m.Description ?? "";
        }

        /// <summary>The menu's heading: the biggest text that isn't inside a button.</summary>
        private static TMP_Text FindHeading(GameObject mainMenu, TMP_Text buttonLabel)
        {
            return mainMenu.GetComponentsInChildren<TMP_Text>(true)
                .Where(t => t.GetComponentInParent<Button>(true) == null)
                .OrderByDescending(t => t.fontSize)
                .FirstOrDefault(t => t.fontSize >= buttonLabel.fontSize);
        }

        /// <summary>Copy a text object for its font/material/colour only (layout and game logic removed).</summary>
        private static TMP_Text CloneText(TMP_Text source, Transform parent, string name, Func<string> text)
        {
            var go = UnityEngine.Object.Instantiate(source.gameObject, parent, false);
            go.name = name;
            go.SetActive(true);
            for (int i = go.transform.childCount - 1; i >= 0; i--) UnityEngine.Object.DestroyImmediate(go.transform.GetChild(i).gameObject);
            foreach (var c in go.GetComponents<Component>())
            {
                if (c is Transform || c is TMP_Text || c is CanvasRenderer) continue;
                // Game components (including TranslateTerm) would put the original text back; we set text ourselves.
                if (c.GetType().Namespace == "family") { UnityEngine.Object.DestroyImmediate(c); continue; }
                if (c is Selectable || c is LayoutElement || c is LayoutGroup || c is ContentSizeFitter) UnityEngine.Object.DestroyImmediate(c);
            }
            var tmp = go.GetComponent<TMP_Text>();
            tmp.raycastTarget = false; // plain text must not block clicks on buttons or the book's page arrows
            tmp.text = text != null ? text() : "";
            if (text != null) go.AddComponent<FixedLabel>().Text = text; // translated constant, re-applied on language change
            return tmp;
        }

        // ---------------------------------------------------------------- diagnostics

        private static void Dump(Transform t, int depth)
        {
            var rt = t as RectTransform;
            var comps = string.Join(",", t.GetComponents<Component>().Where(c => !(c is Transform)).Select(c => c.GetType().Name).ToArray());
            var tmp = t.GetComponent<TMP_Text>();
            var btn = t.GetComponent<Button>();
            var sb = new StringBuilder();
            sb.Append(new string(' ', depth * 2)).Append(t.name).Append(t.gameObject.activeSelf ? "" : " (off)");
            if (rt != null) sb.Append($" pos={rt.anchoredPosition} size={rt.rect.size} anchors={rt.anchorMin}-{rt.anchorMax}");
            sb.Append(" [").Append(comps).Append("]");
            if (tmp != null) sb.Append($" text=\"{tmp.text}\" font={(tmp.font ? tmp.font.name : "-")} size={tmp.fontSize} color={tmp.color}");
            if (btn != null) sb.Append(" onClick=" + string.Join("|", PersistentMethods(btn).ToArray()));
            ModsMenuPlugin.Log.LogInfo("[layout] " + sb);
            for (int i = 0; i < t.childCount; i++) Dump(t.GetChild(i), depth + 1);
        }
    }
}
