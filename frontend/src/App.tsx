import { useEffect, useMemo, useState } from 'react';
import {
  Activity, AlertTriangle, ArrowDownToLine, Bell, Check, ChevronDown, CircleHelp,
  Clock3, CloudOff, Cpu, Database, Download, Gauge, HardDrive, LayoutDashboard,
  MapPin, Menu, Radio, RefreshCw, ShieldAlert, ShieldCheck, Siren, Wifi, X,
} from 'lucide-react';

type State = 'NORMAL' | 'WARNING' | 'DANGER' | 'OFFLINE' | 'SENSOR ERROR';
type LinkState = 'ONLINE' | 'OFFLINE' | 'ERROR' | 'UNVERIFIED';
type LocationReading = {
  location: 'A' | 'B';
  name: string;
  movement: number | null;
  vibration: number | null;
  buzzer: number | null;
  wifi: number | null;
  mpu6050: number | null;
  personMovement: number | null;
  connectionStatus: LinkState;
  lastUpdatedAt: string | null;
  stale: boolean;
};
type Reading = LocationReading & { recordedAt: string };
type EventRecord = Record<string, string | number | null>;
type StatusPayload = {
  mode: 'live';
  overallStatus: State;
  locations: { A: LocationReading; B: LocationReading };
  lastSuccessfulApiAt: string | null;
  communicationStatus: LinkState;
  thresholds?: { warning: number; danger: number };
  readings?: Reading[];
  vibrations?: EventRecord[];
  alerts?: EventRecord[];
  buzzerHistory?: EventRecord[];
  sensorHealth?: { name: string; status: LinkState; detail?: string }[];
  error?: string;
};
type Section = 'overview' | 'history' | 'vibrations' | 'alerts' | 'buzzers' | 'health';

const emptyLocation = (location: 'A' | 'B', name: string): LocationReading => ({
  location, name, movement: null, vibration: null, buzzer: null, wifi: null,
  mpu6050: null, personMovement: null, connectionStatus: 'OFFLINE', lastUpdatedAt: null, stale: true,
});

function demoPayload(scenario: 'NORMAL' | 'WARNING' | 'DANGER'): StatusPayload {
  const now = new Date().toISOString();
  const values = scenario === 'DANGER' ? [2.46, 1.18] : scenario === 'WARNING' ? [0.84, 0.37] : [0.18, 0.12];
  const locations = (['A', 'B'] as const).map((location, index): LocationReading => ({
    location,
    name: `Location ${location}`,
    movement: values[index],
    vibration: scenario === 'NORMAL' ? 0 : index === 0 ? 1 : 0,
    buzzer: scenario === 'DANGER' && index === 0 ? 1 : 0,
    wifi: 1,
    mpu6050: 1,
    personMovement: index === 1 ? 1 : 0,
    connectionStatus: 'ONLINE',
    lastUpdatedAt: now,
    stale: false,
  }));
  const readings = locations.map((location) => ({ ...location, recordedAt: now }));
  return {
    mode: 'live', overallStatus: scenario, locations: { A: locations[0], B: locations[1] },
    lastSuccessfulApiAt: now, communicationStatus: 'ONLINE', thresholds: { warning: 0.65, danger: 1.5 }, readings,
    vibrations: scenario === 'NORMAL' ? [] : [{ location: scenario === 'DANGER' ? 'A' : 'B', startedAt: now, endedAt: null, durationSeconds: null }],
    alerts: scenario === 'NORMAL' ? [] : [{ id: 'DEMO-001', occurredAt: now, location: scenario === 'DANGER' ? 'A' : 'B', type: 'Movement threshold', severity: scenario, value: values[scenario === 'DANGER' ? 0 : 1], description: 'Simulated threshold event' }],
    buzzerHistory: scenario === 'DANGER' ? [{ location: 'A', turnedOnAt: now, turnedOffAt: null, durationSeconds: null, reason: 'Simulated danger threshold' }] : [],
    sensorHealth: [
      { name: 'Location A MPU6050', status: 'ONLINE' }, { name: 'Location A vibration input', status: 'UNVERIFIED', detail: `Latest V1 input: ${scenario === 'NORMAL' ? 'CLEAR' : 'DETECTED'}; sensor health is not independently reported.` },
      { name: 'Location B MPU6050', status: 'ONLINE' }, { name: 'Location B vibration input', status: 'UNVERIFIED', detail: 'Latest V1 input: CLEAR; sensor health is not independently reported.' },
      { name: 'Location A Wi-Fi', status: 'ONLINE' }, { name: 'Location B Wi-Fi', status: 'ONLINE' },
      { name: 'ESP32 Device 1', status: 'ONLINE' }, { name: 'ESP32 Device 2', status: 'ONLINE' },
      { name: 'Blynk API', status: 'ONLINE' },
    ],
  };
}

const stateMeta: Record<State, { label: string; note: string; icon: typeof ShieldCheck }> = {
  NORMAL: { label: 'NORMAL', note: 'All monitored signals are within configured prototype thresholds.', icon: ShieldCheck },
  WARNING: { label: 'WARNING', note: 'A warning threshold has been reached. Review the affected location.', icon: AlertTriangle },
  DANGER: { label: 'DANGER', note: 'A danger threshold has been reached. Follow site response procedures.', icon: Siren },
  OFFLINE: { label: 'OFFLINE', note: 'Required telemetry is missing or stale. Current conditions cannot be confirmed.', icon: CloudOff },
  'SENSOR ERROR': { label: 'SENSOR ERROR', note: 'A required sensor or upstream data field reported an error.', icon: ShieldAlert },
};

function formatTime(value: string | null | undefined) {
  if (!value) return 'No data received';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function displayNumber(value: number | null, digits = 2) {
  return value === null || !Number.isFinite(value) ? '—' : value.toFixed(digits);
}

function csvCell(value: string | number | null | undefined) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

function normalizeState(value: unknown): State {
  return value === 'NORMAL' || value === 'WARNING' || value === 'DANGER' || value === 'SENSOR ERROR' ? value : 'OFFLINE';
}

function App() {
  const [section, setSection] = useState<Section>('overview');
  const [live, setLive] = useState<StatusPayload | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const [scenario, setScenario] = useState<'NORMAL' | 'WARNING' | 'DANGER'>('NORMAL');
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const [historyRows, setHistoryRows] = useState<Reading[]>([]);
  const [eventRows, setEventRows] = useState<EventRecord[]>([]);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [dateFilter, setDateFilter] = useState('');
  const [locationFilter, setLocationFilter] = useState('all');
  const [exportType, setExportType] = useState('readings');

  useEffect(() => {
    let active = true;
    const fetchStatus = async () => {
      try {
        const response = await fetch('/api/status', { cache: 'no-store' });
        if (!response.ok) throw new Error(`Backend returned ${response.status}`);
        const data = await response.json() as StatusPayload;
        if (active) { setLive(data); setApiError(''); }
      } catch (error) {
        if (active) setApiError(error instanceof Error ? error.message : 'Backend unavailable');
      } finally {
        if (active) setLoading(false);
      }
    };
    void fetchStatus();
    const timer = window.setInterval(fetchStatus, 5000);
    return () => { active = false; window.clearInterval(timer); };
  }, [refreshKey]);

  useEffect(() => {
    if (demoMode || section !== 'history') return;
    const params = new URLSearchParams({ limit: '1000' });
    if (dateFilter) params.set('date', dateFilter);
    if (locationFilter !== 'all') params.set('location', locationFilter);
    let active = true;
    void fetch(`/api/history?${params}`, { cache: 'no-store' })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error('History request failed')))
      .then((records: Record<string, unknown>[]) => {
        if (!active) return;
        setHistoryRows(records.map((row) => ({
          location: row.location as 'A' | 'B', name: `Location ${row.location}`,
          movement: row.movement as number | null, vibration: row.vibration as number | null,
          buzzer: row.buzzer as number | null, wifi: row.wifi as number | null,
          mpu6050: row.mpu6050 as number | null, personMovement: row.person_movement as number | null,
          connectionStatus: row.connection_status as LinkState, recordedAt: String(row.recorded_at),
          lastUpdatedAt: String(row.recorded_at), stale: false,
        })));
      })
      .catch(() => { if (active) setHistoryRows([]); });
    return () => { active = false; };
  }, [demoMode, section, dateFilter, locationFilter]);

  useEffect(() => {
    const endpoints: Partial<Record<Section, string>> = { vibrations: 'vibrations', alerts: 'alerts', buzzers: 'buzzer-history' };
    const endpoint = endpoints[section];
    if (demoMode || !endpoint) return;
    const params = new URLSearchParams({ limit: '1000' });
    if (dateFilter) params.set('date', dateFilter);
    if (locationFilter !== 'all') params.set('location', locationFilter);
    let active = true;
    void fetch(`/api/${endpoint}?${params}`, { cache: 'no-store' })
      .then((response) => response.ok ? response.json() : Promise.reject(new Error('Event history request failed')))
      .then((records: EventRecord[]) => { if (active) setEventRows(records); })
      .catch(() => { if (active) setEventRows([]); });
    return () => { active = false; };
  }, [demoMode, section, dateFilter, locationFilter]);

  const data = demoMode ? demoPayload(scenario) : live;
  const sourceLocations = data?.locations ?? { A: emptyLocation('A', 'Location A'), B: emptyLocation('B', 'Location B') };
  const locations = !demoMode && apiError ? {
    A: { ...sourceLocations.A, connectionStatus: 'OFFLINE' as LinkState, stale: true },
    B: { ...sourceLocations.B, connectionStatus: 'OFFLINE' as LinkState, stale: true },
  } : sourceLocations;
  const communicationStatus = !demoMode && apiError ? 'OFFLINE' : data?.communicationStatus;
  const overall = !demoMode && apiError ? 'OFFLINE' : data ? normalizeState(data.overallStatus) : 'OFFLINE';
  const state = stateMeta[overall];
  const StateIcon = state.icon;
  const rows = useMemo(() => {
    const source = data?.readings ?? [];
    const selectedRows = !demoMode && section === 'history' ? historyRows : source;
    return selectedRows.filter((row) => {
      const locationMatches = locationFilter === 'all' || row.location === locationFilter;
      const dateMatches = !dateFilter || row.recordedAt?.slice(0, 10) === dateFilter;
      return locationMatches && dateMatches;
    }).slice().reverse();
  }, [data?.readings, historyRows, locationFilter, dateFilter, section, demoMode]);

  const downloadCsv = async () => {
    if (demoMode) {
      const sample = demoPayload(scenario);
      const exportData: Record<string, { heading: string; rows: (string | number | null)[][] }> = {
        readings: { heading: 'date,time,location,movement,vibration,mpu6050,wifi,buzzer,person_movement', rows: (sample.readings ?? []).map((row) => [row.recordedAt.slice(0, 10), formatTime(row.recordedAt), row.name, row.movement, row.vibration, row.mpu6050, row.wifi, row.buzzer, row.personMovement]) },
        vibrations: { heading: 'location,started_at,ended_at,duration_seconds', rows: (sample.vibrations ?? []).map((row) => [row.location as string, row.startedAt as string, row.endedAt as string | null, row.durationSeconds as number | null]) },
        alerts: { heading: 'id,occurred_at,location,type,severity,value,description', rows: (sample.alerts ?? []).map((row) => [row.id as string, row.occurredAt as string, row.location as string, row.type as string, row.severity as string, row.value as number, row.description as string]) },
        buzzers: { heading: 'location,turned_on_at,turned_off_at,duration_seconds,reason', rows: (sample.buzzerHistory ?? []).map((row) => [row.location as string, row.turnedOnAt as string, row.turnedOffAt as string | null, row.durationSeconds as number | null, row.reason as string]) },
      };
      const report = exportData[exportType] ?? exportData.readings;
      const csv = [report.heading, ...report.rows.map((row) => row.map(csvCell).join(','))].join('\r\n');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = `geoshield-demo-${exportType}.csv`; anchor.click(); URL.revokeObjectURL(url);
      return;
    }
    const params = new URLSearchParams({ type: exportType });
    if (dateFilter) params.set('date', dateFilter);
    if (locationFilter !== 'all') params.set('location', locationFilter);
    const response = await fetch(`/api/export/csv?${params}`);
    if (!response.ok) { setApiError('CSV export unavailable. Check backend connection.'); return; }
    const url = URL.createObjectURL(await response.blob());
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = `geoshield-${exportType}.csv`; anchor.click(); URL.revokeObjectURL(url);
  };

  const navItems: { id: Section; label: string; icon: typeof LayoutDashboard }[] = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard }, { id: 'history', label: 'Data history', icon: Database },
    { id: 'vibrations', label: 'Vibration events', icon: Activity }, { id: 'alerts', label: 'Alert history', icon: Bell },
    { id: 'buzzers', label: 'Buzzer history', icon: Siren }, { id: 'health', label: 'Sensor health', icon: Cpu },
  ];

  const setMode = (demo: boolean) => { setDemoMode(demo); setMobileNavOpen(false); };

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNavOpen ? 'sidebar-open' : ''}`}>
        <div className="brand-lockup">
          <div className="brand-mark"><Activity size={21} strokeWidth={2.2} /></div>
          <div><div className="brand-name">GeoShield</div><div className="brand-caption">Ground Deformation Assessment for Mine Safety</div></div>
          <button className="icon-button mobile-close" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)}><X size={18} /></button>
        </div>
        <div className="project-label">MONITORING</div>
        <nav className="main-nav" aria-label="Main navigation">
          {navItems.map(({ id, label, icon: Icon }) => <button key={id} className={`nav-item ${section === id ? 'nav-active' : ''}`} onClick={() => { setSection(id); setMobileNavOpen(false); }}><Icon size={17} /><span>{label}</span>{id === 'alerts' && data?.alerts?.length ? <span className="nav-count">{data.alerts.length}</span> : null}</button>)}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-connection"><span className={`connection-dot ${communicationStatus === 'ONLINE' ? 'dot-live' : 'dot-offline'}`} /><div><strong>{demoMode ? 'DEMO SIMULATOR' : communicationStatus === 'ONLINE' ? 'API CONNECTED' : 'API DISCONNECTED'}</strong><small>{demoMode ? 'SIMULATED SIGNALS' : 'BLYNK CLOUD'}</small></div></div>
          <div className="sidebar-foot">GEOSHIELD · PROTOTYPE<br />THRESHOLDS ARE CONFIGURABLE</div>
        </div>
      </aside>
      {mobileNavOpen && <button className="nav-backdrop" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />}

      <main className="main-content">
        <header className="topbar">
          <div className="topbar-title"><button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setMobileNavOpen(true)}><Menu size={19} /></button><div><div className="eyebrow">GROUND DEFORMATION ASSESSMENT</div><h1>Mine operations monitor</h1></div></div>
          <div className="topbar-actions">
            <div className={`mode-switch ${demoMode ? 'is-demo' : ''}`}><span className="mode-label">{demoMode ? 'DEMO MODE' : 'LIVE HARDWARE'}</span><button className="toggle" role="switch" aria-checked={demoMode} aria-label="Toggle Demo Mode" onClick={() => setMode(!demoMode)}><span /></button></div>
            <button className="icon-button refresh-button" aria-label="Refresh data" onClick={() => setRefreshKey((key) => key + 1)}><RefreshCw size={17} /></button>
            <div className="topbar-time"><span className={`connection-dot ${demoMode || communicationStatus === 'ONLINE' ? 'dot-live' : 'dot-offline'}`} /><span>{demoMode ? 'SIMULATED' : communicationStatus === 'ONLINE' ? 'CONNECTED' : 'NO SIGNAL'}</span></div>
          </div>
        </header>

        {demoMode && <div className="demo-ribbon"><div><strong>DEMO ENVIRONMENT</strong><span>Simulated values only. Live device data is not being shown.</span></div><label className="scenario-select">SCENARIO<select value={scenario} onChange={(event) => setScenario(event.target.value as typeof scenario)}><option>NORMAL</option><option>WARNING</option><option>DANGER</option></select><ChevronDown size={13} /></label></div>}
        {!demoMode && apiError && <div className="offline-ribbon"><CloudOff size={17} /><span><strong>Live backend unavailable.</strong> No simulated readings are being used. {apiError}</span></div>}

        <div className="page-content">
          <div className="page-heading"><div><div className="eyebrow">{section === 'overview' ? 'SYSTEM OVERVIEW' : 'RECORDS & DIAGNOSTICS'}</div><h2>{navItems.find((item) => item.id === section)?.label ?? 'Overview'}</h2></div><div className="updated-summary"><Clock3 size={15} /><span>Last poll <strong>{formatTime(data?.lastSuccessfulApiAt)}</strong></span></div></div>

          {section === 'overview' && <>
            <section className={`system-status status-${overall.toLowerCase().replace(' ', '-')}`} aria-live="polite">
              <div className="status-main">
                <div className="status-icon"><StateIcon size={25} /></div>
                <div className="status-copy">
                  <div className="status-kicker">OVERALL SYSTEM STATUS</div>
                  <h2>{state.label}</h2>
                  <p>{state.note}</p>
                  <div className="status-side">
                    <span className="status-rule">PRIORITY · DANGER FIRST</span>
                    <strong>{loading && !data ? 'WAITING FOR DATA' : demoMode ? 'DEMO SIGNAL ACTIVE' : data?.communicationStatus === 'ONLINE' ? 'TELEMETRY RECEIVED' : 'AWAITING TELEMETRY'}</strong>
                  </div>
                </div>
              </div>
              <div className="status-visual" aria-hidden="true">
                <div className="visual-orbit visual-orbit-outer" />
                <div className="visual-orbit visual-orbit-inner" />
                <div className="visual-core"><Activity size={26} strokeWidth={1.8} /></div>
                <span className="visual-node visual-node-a"><MapPin size={14} /></span>
                <span className="visual-node visual-node-b"><MapPin size={14} /></span>
                <span className="visual-caption">LIVE MONITORING · 02 NODES</span>
              </div>
            </section>

            <div className="section-title"><div><h3>Monitoring locations</h3><span>Independent device telemetry · 5 second polling</span></div><span className="template-badge"><Radio size={13} /> 2 NODES</span></div>
            <section className="location-grid">
              {(['A', 'B'] as const).map((key) => <LocationCard key={key} reading={locations[key]} warning={data?.thresholds?.warning ?? 0.65} danger={data?.thresholds?.danger ?? 1.5} />)}
            </section>

            <section className="lower-grid">
              <div className="panel health-panel"><div className="panel-heading"><div><h3>Sensor health</h3><p>Hardware signals and data path</p></div><button className="text-button" onClick={() => setSection('health')}>View all <ArrowDownToLine size={14} /></button></div><HealthList items={(data?.sensorHealth ?? defaultHealth(locations, communicationStatus)).slice(0, 5)} /></div>
              <div className="panel comm-panel"><div className="panel-heading"><div><h3>Communications</h3><p>Independent Blynk template links</p></div><Radio size={18} className="cyan-icon" /></div><div className="comm-row"><span>Location A · Template 1</span><StatusPill value={locations.A.connectionStatus} /></div><div className="comm-row"><span>Location B · Template 2</span><StatusPill value={locations.B.connectionStatus} /></div><div className="comm-divider" /><div className="last-success"><span>Last successful API response</span><strong>{formatTime(data?.lastSuccessfulApiAt)}</strong></div><div className="no-displacement"><CircleHelp size={15} /><span>Displacement sensor not configured</span></div></div>
            </section>
            <RecordsSection section="alerts" data={data} onView={() => setSection('alerts')} />
          </>}

          {section !== 'overview' && <RecordsPage section={section} data={data} rows={rows} eventRows={demoMode ? null : eventRows} dateFilter={dateFilter} setDateFilter={setDateFilter} locationFilter={locationFilter} setLocationFilter={setLocationFilter} exportType={exportType} setExportType={setExportType} onExport={downloadCsv} />}

          <footer className="page-footer"><span>GeoShield monitoring prototype</span><span>Thresholds are configurable and are not certified mine-safety limits.</span></footer>
        </div>
      </main>
    </div>
  );
}

function LocationCard({ reading, warning, danger }: { reading: LocationReading; warning: number; danger: number }) {
  const moving = reading.movement !== null && reading.movement >= warning;
  const scale = Math.max(danger * 2, 1);
  return <article className={`location-card ${reading.connectionStatus === 'ONLINE' ? 'location-online' : 'location-offline'}`}>
    <div className="location-head"><div className="location-ident"><span className={`location-pin pin-${reading.location.toLowerCase()}`}><MapPin size={16} /></span><div><h3>{reading.name}</h3><span>ESP32 · DEVICE {reading.location === 'A' ? '01' : '02'}</span></div></div><StatusPill value={reading.connectionStatus} /></div>
    <div className="movement-block"><div className="movement-label"><span>MOVEMENT VALUE</span><span className={moving ? 'movement-alert' : ''}>{reading.movement !== null && reading.movement >= danger ? 'DANGER LEVEL' : moving ? 'WARNING LEVEL' : reading.movement === null ? 'NO SIGNAL' : 'MONITORING'}</span></div><div className="movement-value">{displayNumber(reading.movement)}<small>raw</small></div><div className="movement-meter"><span style={{ width: `${reading.movement === null ? 0 : Math.min(Math.max(reading.movement / scale * 100, 4), 100)}%` }} /></div><div className="meter-labels"><span>0</span><span>Warn ≥ {warning} · Danger ≥ {danger} · prototype values</span><span>{scale.toFixed(1)}</span></div></div>
    <div className="sensor-grid"><SensorMetric label="Vibration" value={reading.vibration === null ? '—' : reading.vibration ? 'DETECTED' : 'CLEAR'} icon={Activity} tone={reading.vibration ? 'warning' : ''} /><SensorMetric label="MPU6050" value={reading.mpu6050 === null ? '—' : reading.mpu6050 ? 'ONLINE' : 'OFFLINE'} icon={Gauge} tone={reading.mpu6050 === 0 ? 'danger' : ''} /><SensorMetric label="Wi-Fi" value={reading.wifi === null ? '—' : reading.wifi ? 'ONLINE' : 'OFFLINE'} icon={Wifi} tone={reading.wifi === 0 ? 'danger' : ''} /><SensorMetric label="Buzzer" value={reading.buzzer === null ? '—' : reading.buzzer ? 'ACTIVE' : 'IDLE'} icon={Siren} tone={reading.buzzer ? 'warning' : ''} /></div>
    <div className="location-foot"><span>Updated {formatTime(reading.lastUpdatedAt)}</span><span className={`signal-label ${reading.connectionStatus === 'ONLINE' ? 'signal-ok' : ''}`}><span className="connection-dot" />{reading.stale ? 'STALE' : reading.connectionStatus}</span></div>
  </article>;
}

function SensorMetric({ label, value, icon: Icon, tone = '' }: { label: string; value: string; icon: typeof Activity; tone?: string }) {
  return <div className={`sensor-metric ${tone}`}><div className="metric-label"><Icon size={13} />{label}</div><strong>{value}</strong></div>;
}

function StatusPill({ value }: { value: LinkState }) {
  return <span className={`status-pill pill-${value.toLowerCase()}`}><span />{value}</span>;
}

function defaultHealth(locations: { A: LocationReading; B: LocationReading }, api?: LinkState) {
  return [
    { name: 'Location A MPU6050', status: locations.A.mpu6050 === null ? 'OFFLINE' as LinkState : locations.A.mpu6050 ? 'ONLINE' as LinkState : 'ERROR' as LinkState },
    { name: 'Location A vibration input', status: 'UNVERIFIED' as LinkState },
    { name: 'Location B MPU6050', status: locations.B.mpu6050 === null ? 'OFFLINE' as LinkState : locations.B.mpu6050 ? 'ONLINE' as LinkState : 'ERROR' as LinkState },
    { name: 'Location B vibration input', status: 'UNVERIFIED' as LinkState },
    { name: 'Blynk API connection', status: api ?? 'OFFLINE' as LinkState },
  ];
}

function HealthList({ items }: { items: { name: string; status: LinkState; detail?: string }[] }) {
  return <div className="health-list">{items.map((item) => <div className="health-row" key={item.name}><span className="health-name"><span className={`health-dot health-${item.status.toLowerCase()}`} /><span className="health-copy"><span>{item.name}</span>{item.detail && <small className="health-detail">{item.detail}</small>}</span></span><span className={`health-status health-text-${item.status.toLowerCase()}`}>{item.status}</span></div>)}</div>;
}

function RecordsSection({ section, data, onView }: { section: 'alerts' | 'vibrations' | 'buzzers'; data: StatusPayload | null; onView: () => void }) {
  const items = section === 'alerts' ? data?.alerts ?? [] : section === 'vibrations' ? data?.vibrations ?? [] : data?.buzzerHistory ?? [];
  return <section className="panel records-panel"><div className="panel-heading"><div><h3>Recent alerts</h3><p>Latest threshold and device events</p></div><button className="text-button" onClick={onView}>Full history <ArrowDownToLine size={14} /></button></div><EventTable section="alerts" items={items.slice(-4).reverse()} empty="No alerts recorded for the current view." /></section>;
}

function RecordsPage({ section, data, rows, eventRows, dateFilter, setDateFilter, locationFilter, setLocationFilter, exportType, setExportType, onExport }: {
  section: Section; data: StatusPayload | null; rows: Reading[]; eventRows: EventRecord[] | null; dateFilter: string; setDateFilter: (value: string) => void; locationFilter: string; setLocationFilter: (value: string) => void; exportType: string; setExportType: (value: string) => void; onExport: () => void;
}) {
  const config: Record<Exclude<Section, 'overview'>, { title: string; description: string; kind: 'readings' | 'vibrations' | 'alerts' | 'buzzers' | 'health' }> = {
    history: { title: 'Sensor readings', description: 'Timestamped records stored by the backend.', kind: 'readings' },
    vibrations: { title: 'Vibration history', description: 'Transitions into and out of vibration detection.', kind: 'vibrations' },
    alerts: { title: 'Alert history', description: 'Severity events generated from calibrated prototype thresholds.', kind: 'alerts' },
    buzzers: { title: 'Buzzer history', description: 'Buzzer state transitions and their recorded reason.', kind: 'buzzers' },
    health: { title: 'Sensor health', description: 'Device, sensor and data-path availability. Vibration sensor health is unverified without a health datastream.', kind: 'health' },
  };
  const kind = config[section as Exclude<Section, 'overview'>].kind;
  const eventDateKey = kind === 'vibrations' ? 'startedAt' : kind === 'alerts' ? 'occurredAt' : 'turnedOnAt';
  const sourceEvents = eventRows ?? (kind === 'vibrations' ? data?.vibrations ?? [] : kind === 'alerts' ? data?.alerts ?? [] : data?.buzzerHistory ?? []);
  const items = sourceEvents.filter((item) => {
    const rawLocation = String(item.location ?? '').replace('Location ', '');
    const eventDate = String(item[eventDateKey] ?? '').slice(0, 10);
    return (locationFilter === 'all' || rawLocation === locationFilter) && (!dateFilter || eventDate === dateFilter);
  });
  return <section className="panel full-records"><div className="panel-heading"><div><h3>{config[section as Exclude<Section, 'overview'>].title}</h3><p>{config[section as Exclude<Section, 'overview'>].description}</p></div><div className="records-count">{kind === 'readings' ? rows.length : kind === 'health' ? data?.sensorHealth?.length ?? 0 : items.length} RECORDS</div></div>
    {kind !== 'health' && <div className="table-controls"><label className="filter-field">DATE<input type="date" value={dateFilter} onChange={(event) => setDateFilter(event.target.value)} /></label><label className="filter-field">LOCATION<select value={locationFilter} onChange={(event) => setLocationFilter(event.target.value)}><option value="all">All locations</option><option value="A">Location A</option><option value="B">Location B</option></select></label><div className="export-control"><label className="filter-field">EXPORT TYPE<select value={exportType} onChange={(event) => setExportType(event.target.value)}><option value="readings">Sensor readings</option><option value="vibrations">Vibration history</option><option value="alerts">Alert history</option><option value="buzzers">Buzzer history</option></select></label><button className="primary-button" onClick={onExport}><Download size={15} />Export CSV</button></div></div>}
    {kind === 'readings' ? <ReadingTable rows={rows} /> : kind === 'health' ? <HealthList items={data?.sensorHealth ?? defaultHealth(data?.locations ?? { A: emptyLocation('A', 'Location A'), B: emptyLocation('B', 'Location B') }, data?.communicationStatus)} /> : <EventTable section={kind} items={items.slice().reverse()} empty={data ? 'No events recorded for the selected filters.' : 'Waiting for backend records. Live history is never simulated.'} />}
    {data && <div className="table-footnote"><HardDrive size={13} />History is stored in the backend database. Displacement is not available in the configured datastreams.</div>}
  </section>;
}

function ReadingTable({ rows }: { rows: Reading[] }) {
  return <div className="table-wrap"><table><thead><tr><th>DATE / TIME</th><th>LOCATION</th><th>MOVEMENT</th><th>VIBRATION</th><th>MPU6050</th><th>WI-FI</th><th>BUZZER</th></tr></thead><tbody>{rows.map((row, index) => <tr key={`${row.recordedAt}-${row.location}-${index}`}><td>{new Date(row.recordedAt).toLocaleString()}</td><td><span className={`table-location loc-${row.location.toLowerCase()}`} />Location {row.location}</td><td className="mono">{displayNumber(row.movement)}</td><td>{bitLabel(row.vibration, 'DETECTED', 'CLEAR')}</td><td>{bitLabel(row.mpu6050, 'ONLINE', 'OFFLINE')}</td><td>{bitLabel(row.wifi, 'ONLINE', 'OFFLINE')}</td><td>{bitLabel(row.buzzer, 'ON', 'OFF')}</td></tr>)}</tbody></table>{rows.length === 0 && <EmptyState text="No stored sensor readings yet. Waiting for live hardware data." />}</div>;
}

function bitLabel(value: number | null, yes: string, no: string) { return value === null ? '—' : value ? yes : no; }

function EventTable({ section, items, empty }: { section: 'vibrations' | 'alerts' | 'buzzers'; items: EventRecord[]; empty: string }) {
  const columns = section === 'alerts' ? ['ID', 'DATE / TIME', 'LOCATION', 'ALERT TYPE', 'SEVERITY', 'SENSOR VALUE', 'DESCRIPTION'] : section === 'vibrations' ? ['LOCATION', 'STARTED', 'ENDED', 'DURATION'] : ['LOCATION', 'BUZZER ON', 'BUZZER OFF', 'DURATION', 'REASON'];
  const keys = section === 'alerts' ? ['id', 'occurredAt', 'location', 'type', 'severity', 'value', 'description'] : section === 'vibrations' ? ['location', 'startedAt', 'endedAt', 'durationSeconds'] : ['location', 'turnedOnAt', 'turnedOffAt', 'durationSeconds', 'reason'];
  return <div className="table-wrap"><table><thead><tr>{columns.map((column) => <th key={column}>{column}</th>)}</tr></thead><tbody>{items.map((item, index) => <tr key={String(item.id ?? item.startedAt ?? item.turnedOnAt ?? index)}>{keys.map((key) => <td key={key}>{formatCell(item[key], key)}</td>)}</tr>)}</tbody></table>{items.length === 0 && <EmptyState text={empty} />}</div>;
}

function formatCell(value: EventRecord[string], key: string) {
  if (value === null || value === undefined || value === '') return '—';
  if (key === 'location' && typeof value === 'string' && !value.startsWith('Location ')) return `Location ${value}`;
  if (key.toLowerCase().endsWith('at') && typeof value === 'string') return new Date(value).toLocaleString();
  if (key === 'durationSeconds') return `${value}s`;
  if (key === 'severity') return <span className={`severity severity-${String(value).toLowerCase()}`}>{String(value)}</span>;
  return String(value);
}

function EmptyState({ text }: { text: string }) { return <div className="empty-state"><Database size={19} /><span>{text}</span></div>; }

export default App;