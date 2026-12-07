import { useState } from 'react';
import { CATEGORIES } from '../../lib/categories';
import { ShapeGlyph } from '../RouteCard';

export default function Legend() {
  const [open, setOpen] = useState(() => typeof window === 'undefined' || window.innerWidth >= 1280);
  const [showThresholds, setShowThresholds] = useState(false);

  return (
    <div className="legend-wrap">
      {!open ? (
        <button
          type="button"
          className="legend-collapsed"
          aria-expanded={false}
          onClick={() => setOpen(true)}
        >
          Legend <span aria-hidden="true">▸</span>
        </button>
      ) : (
        <div className="legend-card">
          <div className="legend-chips">
            {CATEGORIES.map((c) => (
              <span key={c.index} className="legend-chip">
                <span className={`legend-swatch risk-bg-${c.index}`} aria-hidden="true">
                  <ShapeGlyph index={c.index} />
                </span>
                {c.label}
              </span>
            ))}
            <button
              type="button"
              className="legend-info-btn"
              aria-expanded={showThresholds}
              aria-label="Show risk thresholds"
              title="Risk thresholds"
              onClick={() => setShowThresholds((s) => !s)}
            >
              ⓘ
            </button>
            <button
              type="button"
              className="legend-collapse-btn"
              aria-expanded={true}
              aria-label="Collapse legend"
              onClick={() => setOpen(false)}
            >
              <span aria-hidden="true">▾</span>
            </button>
          </div>
          {showThresholds && (
            <div className="legend-popover" role="group" aria-label="Risk thresholds">
              {CATEGORIES.map((c) => (
                <div key={c.index} className="legend-thresh-row">
                  <span className={`legend-swatch risk-bg-${c.index}`} aria-hidden="true">
                    <ShapeGlyph index={c.index} />
                  </span>
                  <strong>{c.label}</strong>
                  <span className="legend-thresh">{c.thresholdWords}</span>
                </div>
              ))}
              <div className="legend-note">Clear on heatmap = Low</div>
              <div className="legend-note">
                Load rules: &gt;30k lb + wind 45+ → No Travel; &gt;40k lb + wind 35+ → at least Severe.
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
