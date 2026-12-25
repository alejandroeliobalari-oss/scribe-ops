/**
 * React Bits Pro App UI styles, as Roster's kit uses them (docs/adr/0054).
 *
 * Every Pro App UI block shares one design system written as class strings (primaryButton,
 * inputBox, menuPopup, tableCell...). scripts/fetch-pro.mjs collects them at build time into the
 * git-ignored src/pro/app-ui.ts, because the licence keeps Pro source out of this public repo.
 * Kit files import them from here, never from @/pro directly, and lay Roster's own rules on top
 * with cn(), which keeps the last of two clashing classes: sizes for touch (ACC3), 16px text in fields on phones (FRM4) and the ACC2 focus ring.
 *
 * `--rb-accent` (the Pro accent) is mapped to Roster's action color in index.css.
 */
import * as pro from "@/pro/app-ui";

// Pro draws its own focus outline in the accent color; Roster keeps one focus ring everywhere (ACC2).
const OWN_FOCUS = /^(dark:)?focus-visible:-?outline(-offset)?(-|$)/;
const strip = (c: string, drop: string[] = []) =>
  c.split(/\s+/).filter((t) => t && !OWN_FOCUS.test(t) && !drop.includes(t)).join(" ");
// Roster's buttons wrap a long label at large text sizes instead of running off the screen (ACC1).
const button = (c: string) => strip(c, ["whitespace-nowrap", "shrink-0"]);
// Buttons are flat: no gradient, gloss or shadow.
const flat = (c: string) => c.split(" ").filter((t) => !/(^|:)(shadow-\[|bg-\[linear-gradient|bg-linear-)/.test(t)).join(" ");

export const text1 = pro.text1;
export const text2 = pro.text2;
export const text3 = pro.text3;
export const typeLabel = pro.typeLabel;
export const typeBodySm = pro.typeBodySm;
export const typeCaption = pro.typeCaption;
export const typeHeadingXs = pro.typeHeadingXs;
export const typeHeadingSm = pro.typeHeadingSm;

// The text color is named so a text size passed by a page (text-base) can't merge it away.
export const primaryButton = `${flat(button(pro.primaryButton))} bg-primary text-primary-foreground`;
export const secondaryButton = flat(button(pro.secondaryButton));
export const ghostButton = button(pro.ghostButton);
export const dangerButton = flat(button(pro.dangerButton));
export const linkButton = button(pro.linkButton);

// Kit fields are bare <input>s next to an absolutely placed icon: no `relative`, or the field paints over it.
export const inputBox = strip(pro.inputBox, ["relative", "cursor-text"]);
export const textareaClass = strip(pro.textareaClass);
export const selectTrigger = strip(pro.selectTrigger);
export const checkbox = strip(pro.checkbox);
export const switchTrack = strip(pro.switchTrack);
export const switchThumb = pro.switchThumb;
export const fieldLabel = pro.fieldLabel;
export const fieldHint = pro.fieldHint;
export const fieldError = pro.fieldError;
export const fieldDescription = pro.fieldDescription;

export const menuPopup = strip(pro.menuPopup, ["flex", "inline-flex", "block"]);
export const menuItem = strip(pro.menuItem);
export const menuItemDanger = strip(pro.menuItemDanger);
export const menuLabel = pro.menuLabel;
export const menuSeparator = pro.menuSeparator;
export const kbd = pro.kbd;
export const tooltip = strip(pro.tooltip, ["inline-flex", "items-center", "gap-2"]);

export const backdrop = pro.backdrop;
// Popovers and <dialog> are hidden by the browser through `display`, so their styles must not set one.
const noDisplay = ["flex", "inline-flex", "block", "flex-col", "items-center", "overflow-hidden"];
export const dialogShell = strip(pro.dialogShell, noDisplay);
export const dialogCard = pro.dialogCard;
export const dialogTitle = pro.dialogTitle;
export const dialogDescription = pro.dialogDescription;
export const sheetPanel = pro.sheetPanel;
export const toast = pro.toast;
export const toastTitle = pro.toastTitle;
export const toastDescription = pro.toastDescription;

export const panel = pro.panel;
export const alert = pro.alert;
export const badge = pro.badge;
export const badgeNeutral = pro.badgeNeutral;
export const skeletonLine = pro.skeletonLine;
export const emptyTitle = pro.emptyTitle;
export const emptyDescription = pro.emptyDescription;

export const table = pro.table;
export const tableHead = pro.tableHead;
export const tableRow = pro.tableRow;
export const tableCell = pro.tableCell;

// Shell (batch 2). The current page keeps Roster's own teal `selected` mark, so Pro's is dropped.
export const navItem = strip(pro.navItem).split(" ").filter((t) => !t.includes("aria-[current=page]")).join(" ");
export const navGroupLabel = pro.navGroupLabel;
export const sidebarSurface = pro.sidebarSurface;
export const hoverFill = pro.hoverFill;

export const commandInput = pro.commandInput;
export const chip = strip(pro.chip, ["whitespace-nowrap"]);
export const chipCount = pro.chipCount;

// Filters and notifications (batch 3).
export const chipRemove = strip(pro.chipRemove);
export const itemRowInteractive = pro.itemRowInteractive;

// Dashboards (batch 4).
export const frameTitle = pro.frameTitle;

export const segmentedTrack = pro.segmentedTrack;
export const segment = strip(pro.segment);
export const statLabel = pro.statLabel;
export const statValue = pro.statValue;
export const progressTrack = pro.progressTrack;
export const progressFill = pro.progressFill;

// File drop (credential uploads, docs/adr/0058): the dashed drop area of the forms-7 application form.
export const dropzone = [pro.dropEdge, pro.cornerSm, pro.transition].join(" ");
export const dropzoneActive = [pro.markEdge, pro.cornerSm, pro.selectedFill, pro.transition].join(" ");

// Trees (org structure, docs/adr/0056): from list-12, a file tree with keyboard navigation.
export const itemRow = pro.itemRow;
export const itemRowSelected = pro.itemRowSelected;
export const itemMeta = pro.itemMeta;
export const disclosureCaret = pro.disclosureCaret;

// Lists of steps (Settings > Training steps, the profile's training steps): list-4's reorderable
// rows and onboarding-3's checklist rows (docs/adr/0057). itemRow and itemMeta are shared with trees.
export const rowsRuled = pro.rowsRuled;
export const itemContent = pro.itemContent;
export const itemTitle = pro.itemTitle;
export const itemDescription = pro.itemDescription;

// Option tiles (Settings > Words, the starter kits, docs/adr/0066): onboarding-4's use-case picker,
// a framed tile per choice with a radio in the corner. Selected uses Roster's selected-pill (tint,
// outlined all round; docs/design/foundations.md) instead of Pro's grey fill.
export const radio = strip(pro.radio);
export const optionTile = pro.frame;
export const optionTileHover = pro.hoverFill;
