import { useEffect, useState } from 'react';
import { LiveMapView } from './components/LiveMapView';
import { ChargeWavesView } from './components/ChargeWavesView';
import { VehicleTwinView } from './components/VehicleTwinView';
import { StreamDagView } from './components/StreamDagView';
import { NavShell } from './components/NavShell';
import { useIonStream } from './hooks/useIonStream';
import type { CityId, ViewId } from './types';

const VIEW_TITLES: Record<ViewId, string> = {
  map: 'Console | ION Dispatcher',
  waves: 'Chargers | ION Dispatcher',
  twin: 'Van Detail | ION Dispatcher',
  dag: 'Under the Hood | ION Dispatcher',
};

export function App() {
  const [city] = useState<CityId>('mumbai');
  const [view, setView] = useState<ViewId>('map');
  const [paused, setPaused] = useState(false);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('VAN-32');

  const stream = useIonStream(city, paused);

  useEffect(() => {
    document.title = VIEW_TITLES[view];
  }, [view]);

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-night text-ink">
      <NavShell
        view={view}
        onViewChange={setView}
        paused={paused}
        onTogglePause={() => setPaused((p) => !p)}
        connected={stream.connected}
        dlqCount={stream.dlqTotal}
        metrics={stream.metrics}
      />

      {view === 'map' && (
        <LiveMapView
          city={city}
          twins={stream.twins}
          hazards={stream.hazards}
          chargers={stream.chargers}
          actions={stream.actions}
          sessionTotals={stream.sessionTotals}
          onSelectVehicle={(vid) => {
            setSelectedVehicleId(vid);
            setView('twin');
          }}
        />
      )}
      {view !== 'map' && (
        <div className="h-full w-full ion-cream-canvas pl-[72px] pt-[68px] pr-3 pb-3">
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
              city={city}
              metrics={stream.metrics}
              actions={stream.actions}
              dlqEvents={stream.dlq}
              dlqTotal={stream.dlqTotal}
              topicHistory={stream.topicHistory}
            />
          )}
        </div>
      )}
    </div>
  );
}

export default App;
