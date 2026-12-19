import { BrandMark } from '../../components/BrandMark';
import { getAppVersion } from '../../utils/extension';

export function App() {
  return (
    <div class="dashboard">
      <header class="dashboard__header">
        <BrandMark variant="horizontal" class="dashboard__logo" />
        <p class="dashboard__badge">Foundation build · v{getAppVersion()}</p>
      </header>

      <main class="dashboard__main">
        <section class="dashboard__card" aria-labelledby="empty-title">
          <h1 id="empty-title">Your product library is not here yet</h1>
          <p>
            This foundation build confirms the extension shell, branding and local-only
            configuration. Saving products, offline storage and library views arrive in
            later milestones.
          </p>

          <h2>What this build includes</h2>
          <ul>
            <li>Minimal toolbar popup and this dedicated library tab.</li>
            <li>Event-driven background worker with no polling or timers.</li>
            <li>No browser permissions, host access or telemetry.</li>
            <li>Strict content security policy with no remote code.</li>
          </ul>

          <p class="muted dashboard__next">
            Next milestones: v0.0.2 technical feasibility prototypes, then v0.1.0 local
            data engine.
          </p>
        </section>
      </main>

      <footer class="dashboard__footer muted">
        Custodarium by Attalos — Preserve what you discover.
      </footer>
    </div>
  );
}
