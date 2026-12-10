import type { ComponentType, Ref, SVGProps } from "react";

import {
  LUCIDE_TO_PIXEL,
  PIXEL_ICON_PATHS,
  type PixelIconPathName,
} from "@/components/pixel-icons/pixel-paths";

/* The console's icons: the website's pixel icons in place of lucide's, under
   lucide's names so a file only changes its import. Sized in styles.css to a
   crisp 12px or 24px inside the footprint its size class asks for. The
   loading spinner stays lucide's: a turning pixel icon reads as a glitch. */

export type PixelIconProps = SVGProps<SVGSVGElement> & {
  ref?: Ref<SVGSVGElement>;
  /* lucide's props, accepted so no call site changes; a pixel icon has no
     stroke. */
  size?: number | string;
  strokeWidth?: number | string;
  absoluteStrokeWidth?: boolean;
};

export type LucideIcon = ComponentType<PixelIconProps>;

const pixelIcon = (name: string, path: PixelIconPathName): LucideIcon => {
  const Icon = ({
    size,
    strokeWidth: _strokeWidth,
    absoluteStrokeWidth: _absoluteStrokeWidth,
    style,
    ...props
  }: PixelIconProps) => (
    <svg
      aria-hidden={props["aria-label"] ? undefined : true}
      data-pixel-icon=""
      fill="currentColor"
      shapeRendering="crispEdges"
      style={
        size === undefined ? style : { width: size, height: size, ...style }
      }
      viewBox="0 0 12 12"
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      <path d={PIXEL_ICON_PATHS[path]} />
    </svg>
  );
  Icon.displayName = name;

  return Icon;
};

const icons = Object.fromEntries(
  Object.entries(LUCIDE_TO_PIXEL).map(([name, path]) => [
    name,
    pixelIcon(name, path),
  ]),
) as Record<keyof typeof LUCIDE_TO_PIXEL, LucideIcon>;

export const {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Bell,
  BookOpen,
  Boxes,
  Brain,
  Building2,
  CalendarIcon,
  ChartNoAxesCombined,
  Check,
  CheckCircle2,
  CheckIcon,
  ChevronDown,
  ChevronDownIcon,
  ChevronLeft,
  ChevronLeftIcon,
  ChevronRight,
  ChevronRightIcon,
  ChevronUp,
  ChevronsUpDown,
  Circle,
  CircleAlert,
  CircleArrowUp,
  CircleCheck,
  CircleDollarSign,
  CircleStop,
  Clock,
  Code,
  Code2,
  Copy,
  CreditCard,
  Database,
  Download,
  ExternalLink,
  FileCheck2,
  FileText,
  FileWarning,
  FlaskConical,
  FlaskRound,
  Hash,
  Info,
  KeyRound,
  Lightbulb,
  Link2,
  LogOut,
  Logs,
  Mail,
  MailCheck,
  MessageSquare,
  MessagesSquare,
  MoreHorizontal,
  PackageOpen,
  PanelLeft,
  Pencil,
  Play,
  PlugZap,
  Plus,
  RefreshCw,
  Rocket,
  RotateCcw,
  Scale,
  Search,
  Settings,
  Share2,
  ShieldCheck,
  Sigma,
  Square,
  Terminal,
  TerminalSquare,
  Trash2,
  TriangleAlert,
  Undo2,
  Unplug,
  Upload,
  User,
  UserRound,
  WalletCards,
  Wrench,
  X,
  Zap,
} = icons;

/* Kept from lucide: the spinner (see above), and an arrow pixelarticons has
   no match for. */
export { ArrowDownLeft, Loader2, LoaderCircle } from "lucide-react";
