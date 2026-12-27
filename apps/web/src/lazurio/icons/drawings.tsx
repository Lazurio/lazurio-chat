import {
  createLucideIcon,
  type LucideIcon,
  type LucideProps,
} from "lucide-react/dist/esm/lucide-react.js";
import { forwardRef } from "react";

import { iconPaths, type IconName } from "./paths";

// Let Lucide handle SVG props, accessibility, CSS classes and absolute stroke widths.
function draw(name: string, path: IconName): LucideIcon {
  const Glyph = createLucideIcon(name, [["path", { d: iconPaths[path], key: path }]]);
  const Drawing = forwardRef<SVGSVGElement, LucideProps>(
    ({ strokeWidth = 1.65, ...props }, ref) => (
      <Glyph {...props} strokeWidth={strokeWidth} ref={ref} />
    ),
  );
  Drawing.displayName = Glyph.displayName;
  return Drawing;
}

export const ArrowDown = draw("arrow-down", "lower");
export const ArrowLeft = draw("arrow-left", "back");
export const ArrowRight = draw("arrow-right", "right");
export const ArrowUp = draw("arrow-up", "up");
export const ArrowUpRight = draw("arrow-up-right", "external");
export const BookOpen = draw("book-open", "book");
export const Bot = draw("bot", "bot");
export const Box = draw("box", "box");
export const Briefcase = draw("briefcase", "work");
export const Building = draw("building", "building");
export const Calendar = draw("calendar", "calendar");
export const ChartNoAxesColumn = draw("chart-no-axes-column", "chart");
export const Check = draw("check", "check");
export const ChevronDown = draw("chevron-down", "down");
export const ChevronRight = draw("chevron-right", "next");
export const ChevronsUp = draw("chevrons-up", "collapse");
export const ChevronsUpDown = draw("chevrons-up-down", "arrows");
export const CircleDot = draw("circle-dot", "issue");
export const Clock = draw("clock", "clock");
export const Clock3 = draw("clock-3", "clock");
export const CreditCard = draw("credit-card", "card");
export const Download = draw("download", "download");
export const Ellipsis = draw("ellipsis", "dots");
export const ExternalLink = draw("external-link", "external");
export const Eye = draw("eye", "eye");
export const File = draw("file", "doc");
export const FileText = draw("file-text", "doc");
export const FlaskConical = draw("flask-conical", "labs");
export const Folder = draw("folder", "files");
export const FolderClosed = draw("folder-closed", "files");
export const Gauge = draw("gauge", "paceEven");
export const GitBranch = draw("git-branch", "branch");
export const GitPullRequest = draw("git-pull-request", "pr");
export const GitPullRequestArrow = draw("git-pull-request-arrow", "pr");
export const History = draw("history", "history");
export const House = draw("house", "house");
export const Inbox = draw("inbox", "inbox");
export const KeyRound = draw("key-round", "key");
export const Keyboard = draw("keyboard", "keyboard");
export const Languages = draw("languages", "language");
export const Layers = draw("layers", "group");
export const LayoutGrid = draw("layout-grid", "apps");
export const Link = draw("link", "link");
export const Link2 = draw("link-2", "link");
export const Lock = draw("lock", "lock");
export const LogOut = draw("log-out", "logout");
export const Mail = draw("mail", "mail");
export const MapPin = draw("map-pin", "place");
export const Maximize = draw("maximize", "full");
export const Maximize2 = draw("maximize-2", "full");
export const Menu = draw("menu", "menu");
export const MessageSquare = draw("message-square", "chat");
export const MessageSquareText = draw("message-square-text", "chat");
export const MessagesSquare = draw("messages-square", "chats");
export const Minimize = draw("minimize", "restore");
export const Minimize2 = draw("minimize-2", "restore");
export const Minus = draw("minus", "minus");
export const Monitor = draw("monitor", "monitor");
export const Moon = draw("moon", "moon");
export const MoveUpRight = draw("move-up-right", "external");
export const Package = draw("package", "box");
export const Palette = draw("palette", "palette");
export const PanelBottom = draw("panel-bottom", "bottom");
export const PanelLeft = draw("panel-left", "panel");
export const PanelRight = draw("panel-right", "side");
export const Paperclip = draw("paperclip", "clip");
export const PenLine = draw("pen-line", "pencil");
export const Pencil = draw("pencil", "pencil");
export const Pin = draw("pin", "pin");
export const Plus = draw("plus", "plus");
export const RefreshCw = draw("refresh-cw", "refresh");
export const Route = draw("route", "route");
export const Search = draw("search", "search");
export const Server = draw("server", "server");
export const Settings = draw("settings", "gear");
export const Settings2 = draw("settings-2", "settings");
export const ShieldCheck = draw("shield-check", "shield");
export const SlidersHorizontal = draw("sliders-horizontal", "settings");
/** No name of Lucide's: its sparkles stand for other things. */
export const Sparks = draw("sparks", "sparks");
export const SquareArrowOutUpRight = draw("square-arrow-out-up-right", "external");
export const SquareMenu = draw("square-menu", "details");
export const SquarePen = draw("square-pen", "new");
export const Star = draw("star", "star");
export const Sun = draw("sun", "sun");
export const Tag = draw("tag", "price");
export const Terminal = draw("terminal", "terminal");
export const TrendingDown = draw("trending-down", "paceDown");
export const TrendingUp = draw("trending-up", "paceUp");
export const TriangleAlert = draw("triangle-alert", "alert");
export const User = draw("user", "personal");
export const UserRound = draw("user-round", "personal");
export const Users = draw("users", "people");
export const X = draw("x", "close");
export const Zap = draw("zap", "auto");
