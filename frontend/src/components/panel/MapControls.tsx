interface Props {
  onFit: () => void;
  showHeatmap: boolean;
  onToggleHeatmap: () => void;
  showCheckpoints: boolean;
  onToggleCheckpoints: () => void;
  canZoom?: boolean;
  onZoomIn?: () => void;
  onZoomOut?: () => void;
}

export default function MapControls(p: Props) {
  return (
    <div className="map-controls" aria-label="Map controls">
      <button type="button" className="map-icon-btn" onClick={p.onFit} title="Fit routes" aria-label="Fit all routes on map">
        ⛶
      </button>
      <button
        type="button"
        className="map-icon-btn"
        aria-pressed={p.showHeatmap}
        onClick={p.onToggleHeatmap}
        title="Weather heatmap"
        aria-label="Toggle weather heatmap"
      >
        ≋
      </button>
      <button
        type="button"
        className="map-icon-btn"
        aria-pressed={p.showCheckpoints}
        onClick={p.onToggleCheckpoints}
        title="Checkpoints"
        aria-label="Toggle checkpoints"
      >
        ⚑
      </button>
      {p.canZoom && (
        <>
          <button type="button" className="map-icon-btn" onClick={p.onZoomIn} title="Zoom in" aria-label="Zoom in">
            +
          </button>
          <button type="button" className="map-icon-btn" onClick={p.onZoomOut} title="Zoom out" aria-label="Zoom out">
            −
          </button>
        </>
      )}
    </div>
  );
}
