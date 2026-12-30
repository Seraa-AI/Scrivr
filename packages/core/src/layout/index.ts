export { CharacterMap } from "./CharacterMap";
export { ExclusionManager } from "./ExclusionManager";
export type { AvailableSegment, ExclusionRect, LineSpace } from "./ExclusionManager";
export type { GlyphEntry, LineEntry, CoordsResult, ObjectRectEntry } from "./CharacterMap";
export { resolvePointOwner } from "./pointOwnership";
export type { PointOwner, PointOwnershipInput } from "./pointOwnership";
// `HoverEvent.point` is a PagePoint. Resolving one needs tile geometry only
// the pointer controller has, so the functions that build it stay internal.
export type { PagePoint, PageRegion } from "./pagePoint";
export { TextMeasurer } from "./TextMeasurer";
export type {
  FontMetrics,
  RunMetrics,
  TextMeasureContext,
  TextMeasurerLike,
  TextMeasurerOptions,
} from "./TextMeasurer";
export { LineBreaker } from "./LineBreaker";
export type { InputSpan, LayoutSpan, LayoutLine, LineSpaceProvider } from "./LineBreaker";
export { layoutBlock, resolveLeafBlockDimensions, computeAlignmentOffset, computeJustifySpaceBonus, countSpaces } from "./BlockLayout";
export { chromeBlocks } from "./chromeBlocks";
export type { LayoutBlock, LayoutBlockKind, BlockLayoutOptions, MarkerLine, LaidRegion, RegionFloat } from "./BlockLayout";
export { runPipeline, buildFragments, defaultPageConfig, defaultPagelessConfig, collapseMargins } from "./PageLayout";
export type { PageConfig, ContentRegion, LayoutPage, DocumentLayout, PageLayoutOptions, LayoutFragment } from "./PageLayout";
export type {
  WrapMode,
  PositionMode,
  XAlign,
  LegacyWrappingMode,
  AnchoredPlacement,
  WrapDistance,
  AnchoredSpec,
  PlacementPatch,
  AnchoredObjectInput,
  AnchoredObjectPlacement,
  WrapZone,
  AnchoredObjectSolverResult,
} from "./AnchoredObjects";
export {
  ANCHORED_OBJECT_MARGIN,
  anchoredOf,
  wrapDistanceOf,
  floats,
  placementAttrs,
  isXAlignValue,
  resolveImageX,
  isWrapModeValue,
  isLegacyWrappingMode,
  compareAnchoredObjectPaintOrder,
  compareAnchoredObjectHitOrder,
} from "./AnchoredObjects";
export { applyPageFont, defaultFontConfig, getBlockStyle, DEFAULT_FONT_FAMILY } from "./FontConfig";
export type { FontConfig, BlockStyle } from "./FontConfig";
export type {
  PageMetrics,
  PageFlowMetrics,
  ChromeContribution,
  ResolvedChrome,
  LayoutIterationContext,
  PageChromeMeasureInput,
  PageChromePaintContext,
  PageChromeContribution,
} from "./PageMetrics";
export {
  buildPageStarts,
} from "./PageMetrics";
export { runMiniPipeline } from "./runMiniPipeline";
export type { MiniPipelineOptions } from "./runMiniPipeline";
export { resolveFont } from "./StyleResolver";
export { BlockRegistry, InlineRegistry, breakOf, nodeLayout, DEFAULT_NODE_LAYOUT } from "./BlockRegistry";
export { regionAtCoords } from "./regionHitTest";
export { LayoutCoordinator } from "./LayoutCoordinator";
export type { LayoutCoordinatorOptions } from "./LayoutCoordinator";
export type {
  BlockStrategy,
  BlockRenderContext,
  BreakKind,
  CompositeLayout,
  CompositeUnit,
  InlineStrategy,
  InlineLine,
  RegionInset,
  RegionPlacement,
  NodeLayout,
  UnitItem,
  WrapperLayout,
  WrapPlacement,
  WrapScope,
} from "./BlockRegistry";
export { TextBlockStrategy } from "./TextBlockStrategy";
// Canvas and PDF draw a block's marker from the same anchor.
export { markerAnchorOf } from "./markers";
export type { BlockMarker, LaidMarker, MarkerFace, MarkerPainter, PlacedMarker } from "./markers";
