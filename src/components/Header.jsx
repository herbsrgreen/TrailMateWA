import { useState } from "react";
import { TRAIL_ALERT_TYPES, trailAlerts } from "../data/trailAlerts";

function Header() {
  const [isAlertsOpen, setIsAlertsOpen] = useState(false);
  const alertTypesById = new Map(
    TRAIL_ALERT_TYPES.map((alertType) => [alertType.id, alertType.label]),
  );

  return (
    <header className="map-topbar">
      <div className="brand-lockup">
        <img
          className="brand-logo"
          src={`${import.meta.env.BASE_URL}assets/trailmatewa-logo.png`}
          alt="TrailMate WA"
        />
      </div>
      <div className="trail-alerts-control">
        <button
          className={`trail-alerts-button${isAlertsOpen ? " is-active" : ""}`}
          type="button"
          aria-expanded={isAlertsOpen}
          aria-controls={isAlertsOpen ? "trail-alerts-panel" : undefined}
          onClick={() => setIsAlertsOpen((isOpen) => !isOpen)}>
          <span aria-hidden="true">⚠</span>
          Alerts
        </button>
        {isAlertsOpen && (
          <section
            className="trail-alerts-panel"
            id="trail-alerts-panel"
            aria-labelledby="trail-alerts-heading">
            <div className="trail-alerts-panel-heading">
              <h2 id="trail-alerts-heading">Trail alerts</h2>
              <button
                type="button"
                className="trail-alerts-close"
                onClick={() => setIsAlertsOpen(false)}
                aria-label="Close trail alerts">
                ×
              </button>
            </div>
            {trailAlerts.length === 0 ? (
              <p className="trail-alerts-empty">No current trail alerts.</p>
            ) : (
              <ul className="trail-alert-list">
                {trailAlerts.map((alert) => (
                  <li className="trail-alert-item" key={alert.id}>
                    <span className="trail-alert-type">
                      {alertTypesById.get(alert.type) ?? "Trail alert"}
                    </span>
                    <strong>{alert.trailName}</strong>
                    <p>{alert.description}</p>
                    {alert.reportedAt && (
                      <time dateTime={alert.reportedAt}>
                        {new Date(alert.reportedAt).toLocaleDateString()}
                      </time>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </header>
  );
}

export default Header;
