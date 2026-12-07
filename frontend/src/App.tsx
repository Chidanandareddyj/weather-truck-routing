import { Suspense, lazy, useMemo, useRef } from 'react';
import TripForm from './components/TripForm';
import RouteCard, { RiskStrip } from './components/RouteCard';
import ForecastDock from './components/ForecastDock';
import TopBar from './components/panel/TopBar';
import { BannerList, ErrorCard, HowScored, LoadingCard } from './components/panel/Banners';
import MapErrorBoundary from './components/panel/ErrorBoundary';
import Legend from './components/panel/Legend';
import MapControls from './components/panel/MapControls';
import { routeLabel, useTripRunner } from './components/panel/useTripRunner';
import { browserTimeZone, floorHourUTC, formatLocalDateTime } from './lib/time';

const LazyMapView = lazy(() => import('./components/MapView'));

export default function App() {
  const r = useTripRunner();
  const dragY = useRef<number | null>(null);
  const dragged = useRef(false);

  const orderedRoutes = useMemo(() => {
    if (!r.scoreResp) return [];
    const recId = r.scoreResp.recommended_route_id;
    return [...r.scoreResp.routes].sort((a, b) => {
      const rankOf = (x: typeof a) => (x.id === recId || x.recommended ? 0 : 1);
      return rankOf(a) - rankOf(b) || a.rank - b.rank;
    });
  }, [r.scoreResp]);

  const windowHours = r.selectedRoute ? r.selectedRoute.duration_s / 3600 : 0;
  const sourceTone = r.demoScenario
    ? 'demo'
    : r.serverWarnings.some((w) => w.code === 'WEATHER_FALLBACK_PROVIDER')
      ? 'fallback'
      : 'live';

  function onHandlePointerDown(e: React.PointerEvent) {
    dragY.current = e.clientY;
    dragged.current = false;
  }
  function onHandlePointerUp(e: React.PointerEvent) {
    if (dragY.current == null) return;
    const dy = e.clientY - dragY.current;
    dragY.current = null;
    if (Math.abs(dy) > 36) {
      dragged.current = true;
      if (dy < 0) r.setSheetSnap(r.sheetSnap === 'peek' ? 'half' : 'full');
      else r.setSheetSnap(r.sheetSnap === 'full' ? 'half' : 'peek');
    }
  }
  function onHandleClick() {
    if (dragged.current) { dragged.current = false; return; }
    r.cycleSnap();
  }

  return (
    <div className={`shell sheet-${r.sheetSnap}`}>
      <a className="skip-link" href="#panel">Skip to trip panel</a>
      <TopBar
        originLabel={r.form.origin.label}
        destinationLabel={r.form.destination.label}
        departure={r.departureDate}
        loadLb={r.form.loadWeightLb}
        dataSourceTone={sourceTone}
      />

      <div className="layout">
        <aside id="panel" className="panel" aria-label="Trip planning panel" tabIndex={-1}>
          <button
            type="button"
            className="sheet-handle"
            aria-label="Trip panel size"
            aria-expanded={r.sheetSnap !== 'peek'}
            onClick={onHandleClick}
            onPointerDown={onHandlePointerDown}
            onPointerUp={onHandlePointerUp}
            onKeyDown={(e) => {
              if (e.key === 'ArrowUp') r.setSheetSnap(r.sheetSnap === 'peek' ? 'half' : 'full');
              if (e.key === 'ArrowDown') r.setSheetSnap(r.sheetSnap === 'full' ? 'half' : 'peek');
            }}
          >
            <span className="sheet-grab" aria-hidden="true" />
          </button>

          {r.isMobile && r.sheetSnap === 'peek' && r.hasResult && r.recommendedRoute && (
            <div className="sheet-hero-lite" aria-hidden="true">
              <span className="sheet-hero-lite-text">
                Recommended: Route {routeLabel(r.recommendedRoute)} · {Math.round(r.recommendedRoute.distance_mi).toLocaleString('en-US')} mi · avg risk {(r.recommendedRoute.average_risk ?? 0).toFixed(2)}/4
              </span>
              <RiskStrip route={r.recommendedRoute} small />
            </div>
          )}

          <div className="panel-inner">
            {!r.hasResult && (
              <div className="plan-head">
                <h2 className="plan-title">Plan a haul</h2>
                <p className="plan-explainer">Compare 3 routes by forecast weather at your arrival times.</p>
              </div>
            )}

            {(!r.hasResult || r.formOpen) && (
              <TripForm
                values={r.form}
                onChange={r.setForm}
                errors={r.errors}
                onTouch={(k) => r.touched((t) => ({ ...t, [k]: true }))}
                onSubmit={() => void r.runTrip(r.form)}
                loading={r.loading}
                onExample={() => r.applyExample('chicago')}
                onExampleSeattle={() => r.applyExample('seattle')}
                demoEnabled={r.demoEnabled}
                demoScenario={r.demoScenario}
                onDemoScenario={r.handleDemoScenario}
              />
            )}
            {r.hasResult && !r.formOpen && (
              <div className="summary-row">
                <span className="summary-text">
                  {r.form.origin.label || 'Origin'} → {r.form.destination.label || 'Destination'} ·{' '}
                  {r.departureDate ? formatLocalDateTime(r.departureDate) : ''} · {Number(r.form.loadWeightLb).toLocaleString('en-US')} lb
                </span>
                <button type="button" className="btn-secondary" onClick={() => { r.setFormOpen(true); if (r.isMobile) r.setSheetSnap('half'); }}>
                  Edit
                </button>
              </div>
            )}

            <BannerList
              warnings={r.serverWarnings}
              demoScenario={r.demoScenario}
              fewerThan3={r.hasResult && r.fewerThan3}
              routesCount={r.scoreResp?.routes.length ?? 0}
              allNoTravel={r.allNoTravel}
              heatError={r.heatError}
              onRetryHeatmap={() => void r.retryHeatmap()}
              onDepartOffset={r.runScoreOnly}
            />

            {r.error && (
              <ErrorCard code={r.error.code} message={r.error.message} kind={r.errorKind} onRetry={() => void r.runTrip(r.form)} />
            )}

            {r.loading && <LoadingCard phase={r.phase} stage={r.stage} cold={r.cold} />}

            {r.hasResult && (
              <section className="results" aria-label="Route results">
                <div className="results-head">
                  <strong className="results-title">
                    Recommended: Route {r.recommendedRoute ? routeLabel(r.recommendedRoute) : '—'}
                  </strong>
                  <span className="results-hint">
                    {orderedRoutes.length} routes · Times in {browserTimeZone()} · ETAs use free-flow router times (no traffic/rest stops).
                  </span>
                </div>
                {orderedRoutes.map((route) => (
                  <RouteCard
                    key={route.id}
                    route={route}
                    isFastest={route.id === r.fastestId}
                    isSelected={route.id === r.selectedId}
                    isHover={route.id === r.hoverId}
                    onSelect={r.setSelectedId}
                    onHover={r.setHoverId}
                    onCheckpointHover={r.setHoverCp}
                  />
                ))}
              </section>
            )}

            <HowScored attribution={r.scoreResp?.attribution} />
          </div>
        </aside>

        <main className="mapwrap" aria-label="Map">
          <div className="map-canvas-wrap">
            <MapErrorBoundary>
              <Suspense fallback={<div className="map-skeleton skel" role="status" aria-label="Loading map" />}>
                <LazyMapView
                  grayRoutes={!r.scoreResp && r.routesResp ? r.routesResp.routes : null}
                  scoredRoutes={r.scoreResp?.routes ?? null} recommendedId={r.scoreResp?.recommended_route_id ?? null}
                  selectedId={r.selectedId} hoverId={r.hoverId} hoverCheckpoint={r.hoverCp}
                  showHeatmap={r.showHeat} showCheckpoints={r.showCp}
                  heatmapCells={r.heatResp?.cells ?? null} heatmapFrames={r.heatResp?.frames ?? null}
                  cellDeg={r.heatResp?.cell_deg ?? 0.25} hour={r.hour}
                  originPoint={r.originPoint} destPoint={r.destPoint}
                  onSelectRoute={r.handleSelect} onHoverRoute={r.setHoverId} onMapReady={r.onMapReady}
                  fitSignal={r.fitSignal} perfEnabled={r.perfEnabled} onPerf={r.onPerf} onFrame={r.onFrame}
                />
              </Suspense>
            </MapErrorBoundary>

            <MapControls
              onFit={() => r.setFitSignal((s) => s + 1)}
              showHeatmap={r.showHeat}
              onToggleHeatmap={() => r.setShowHeat((s) => !s)}
              showCheckpoints={r.showCp}
              onToggleCheckpoints={() => r.setShowCp((s) => !s)}
              canZoom={r.canZoom}
              onZoomIn={r.zoomIn}
              onZoomOut={r.zoomOut}
            />
            <Legend />

            {!r.hasResult && (
              <div className="map-empty-caption">Enter a trip to compare 3 routes by forecast weather.</div>
            )}

            {r.perfEnabled && (
              <div className="perf-box" role="status">
                {`slider paint-call last ${r.perf.paintLast.toFixed(2)} ms\npaint-call p95 ${r.perf.paintP95.toFixed(2)} ms (JS setPaintProperty x2)\nslider frame last ${r.perf.frameLast.toFixed(2)} ms\nframe p95 ${r.perf.frameP95.toFixed(2)} ms (hour change to render, incl. raster) (${r.perf.count} samples)`}
              </div>
            )}
          </div>

          <ForecastDock
            departure={r.departureDate ? floorHourUTC(r.departureDate) : null}
            durationHours={windowHours}
            windowHours={windowHours}
            enabled={!!r.heatResp}
            loadingFrames={r.loading && !r.heatResp}
            hour={r.hour}
            onHourChange={r.onHourChange}
            onPerf={r.onPerf}
            hourStats={r.heatResp ? r.hourStats : null}
          />
        </main>
      </div>

      <div className="sr-only" aria-live="polite" role="status">{r.liveMsg}</div>
    </div>
  );
}
