import { useEffect, useState } from 'react';
import { LiveMapView } from './components/LiveMapView';
import { ChargeWavesView } from './components/ChargeWavesView';
import { VehicleTwinView } from './components/VehicleTwinView';
import { StreamDagView } from './components/StreamDagView';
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

      {view === 'map' && (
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
      )}
      {view === 'waves' && (
        <ChargeWavesView city={city} chargers={stream.chargers} />
      )}
      {view === 'twin' && (
        <VehicleTwinView
          city={city}
          twins={stream.twins}
          actions={stream.actions}
          selectedVehicleId={selectedVehicleId}
          onSelectVehicle={setSelectedVehicleId}
        />
      )}
      {view === 'dag' && (
        <StreamDagView
          metrics={stream.metrics}
          actions={stream.actions}
          dlqEvents={stream.dlq}
        />
      )}
    </div>
  );
}

export default App;
