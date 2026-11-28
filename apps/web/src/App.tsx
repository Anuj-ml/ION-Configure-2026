import { useEffect, useState } from 'react';
import { LiveMapView } from './components/LiveMapView';
import { NavShell } from './components/NavShell';
import { useIonStream } from './hooks/useIonStream';
import type { CityId, ViewId } from './types';

const VIEW_TITLES: Record<ViewId, string> = {
  map: 'Live Map | ION Swarm Mobility',
  waves: 'Charge Waves | ION Swarm Mobility',
  twin: 'Vehicle Twin | ION Swarm Mobility',
  dag: 'Stream DAG | ION Swarm Mobility',
};

export function App() {
  const [city, setCity] = useState<CityId>('bengaluru');
  const [view, setView] = useState<ViewId>('map');
  const [paused, setPaused] = useState(false);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('VAN-14');

  const stream = useIonStream(city, paused);

  useEffect(() => {
    document.title = VIEW_TITLES[view];
  }, [view]);

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-plinth text-ink">
      <NavShell
        city={city}
        onCityChange={setCity}
        view={view}
        onViewChange={setView}
        paused={paused}
        onTogglePause={() => setPaused((p) => !p)}
        connected={stream.connected}
        metrics={stream.metrics}
      />

      {view === 'map' ? (
        <LiveMapView
          city={city}
          twins={stream.twins}
          hazards={stream.hazards}
          chargers={stream.chargers}
          actions={stream.actions}
          onSelectVehicle={(vid) => {
            setSelectedVehicleId(vid);
            setView('twin');
          }}
        />
      ) : (
        <main className="flex h-full w-full items-center justify-center p-10">
          <div className="ion-paper max-w-md p-6 text-center">
            <p className="font-mono text-[11px] tracking-[0.12em] text-muted uppercase">
              :: PHASE 4 VIEW ({view.toUpperCase()})
            </p>
            <h1 className="mt-2 text-2xl font-normal text-ink">
              {VIEW_TITLES[view].split(' | ')[0]}
            </h1>
            <p className="mt-2 text-sm text-muted">
              Stream hydrated ({Object.keys(stream.twins).length} vans, {Object.keys(stream.chargers).length} hubs, {stream.actions.length} dispatches). Selected: {selectedVehicleId}.
            </p>
          </div>
        </main>
      )}
    </div>
  );
}

export default App;
