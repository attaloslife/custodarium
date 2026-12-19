import { BrandMark } from '../../components/BrandMark';
import { getAppVersion, openDashboard } from '../../utils/extension';
import { useState } from 'preact/hooks';

export function App() {
  const [error, setError] = useState<string | null>(null);

  async function handleOpenDashboard() {
    try {
      setError(null);
      await openDashboard();
      window.close();
    } catch {
      setError('Could not open the library tab. Please try again.');
    }
  }

  return (
    <main class="popup">
      <header class="popup__header">
        <BrandMark variant="symbol" class="popup__mark" />
        <div>
          <h1 class="popup__title">Custodarium</h1>
          <p class="muted popup__byline">by Attalos</p>
        </div>
      </header>

      <p class="popup__badge">Foundation build · v{getAppVersion()}</p>

      <p class="popup__notice">
        This is the extension shell only. Product capture, offline storage and library
        organisation are not implemented yet.
      </p>

      <button type="button" class="popup__action" onClick={handleOpenDashboard}>
        Open library preview
      </button>

      {error ? (
        <p role="alert" class="popup__error">
          {error}
        </p>
      ) : null}

      <footer class="popup__footer muted">Preserve what you discover.</footer>
    </main>
  );
}
