import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Anchor,
  BookOpen,
  Car,
  CheckCircle2,
  Clock,
  Cloud,
  Compass,
  Eye,
  FileDown,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  MapPin,
  Navigation,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plane,
  RefreshCw,
  Route,
  Share2,
  ShieldAlert,
  Sparkles,
  Table2,
  Trash2,
  Undo2,
  Upload,
  Waves,
  Wind,
  Zap,
} from 'lucide-react';
import { useLocale } from '../../context/LocaleContext';
import { useUnits } from '../../context/UnitsContext';
import { getTrackSessions } from '../../db/database';
import { searchLocationsNominatim } from '../../services/geocodingService';
import {
  buildFallbackKpDataset,
  classifyKpScale,
  fetchNoaaKpIndex,
  loadCachedKpDataset,
  loadManualKpOverride,
  type KpIndexDataset,
} from '../../services/kpIndexService';
import {
  exportAndDeliverFile,
  shareDeliveredPayload,
  type ExportDeliveryResult,
} from '../../services/platform/ShareService';
import {
  fetch4DRouteForecast,
  formatRouteBriefingCsv,
  formatRouteBriefingHtml,
  formatRouteBriefingMarkdown,
  generateRouteBriefingDocxBytes,
  generateRouteBriefingPdfBytes,
  ROUTE_AERIAL_DISCLAIMER_EN,
  ROUTE_AERIAL_DISCLAIMER_PT,
  ROUTE_DHN_DISCLAIMER_EN,
  ROUTE_DHN_DISCLAIMER_PT,
  ROUTE_ROAD_DISCLAIMER_EN,
  ROUTE_ROAD_DISCLAIMER_PT,
  type RouteForecast4DResult,
  type RouteMissionCategory,
} from '../../services/routeForecastService';
import type { ExportFormat, TrackSession } from '../../types/field';
import type { RoutePlanningTabProps } from '../../types/v4';
import { formatCardinalDirection } from '../../utils/exporters';
import {
  buildCheckpointsFromPoints,
  parseRouteFileContent,
  type ImportedRoutePoint,
} from '../../utils/routeImporter';
import { safeAction } from '../../utils/safeAction';
import {
  convertWaveHeight,
  convertWindSpeed,
  windSpeedToKmh,
} from '../../utils/units';
import { CollapsibleModule } from '../common/CollapsibleModule';
import { HelpPopover } from '../common/HelpPopover';
import { ModuleErrorBoundary } from '../common/ModuleErrorBoundary';
import { NumericInput } from '../common/NumericInput';
import { RouteMapCanvas } from './RouteMapCanvas';
import { RouteProfileChart } from './RouteProfileChart';
import {
  buildDefaultDepartureInputValue,
  buildQuickExampleRoute,
  formatAltitudeWithUnit,
  formatCompactDistance,
  formatDurationCompact,
  formatExactEtaDateTime,
  formatExactEtaHHMM,
  formatRelativeWindSummary,
  formatRouteDistance,
  formatRouteStatusLabel,
  getStatusBadgeClasses,
  interpolatePointAToPointB,
  parseDateTimeLocalToUnix,
  readUploadedRouteFile,
  slugifyRouteFilename,
  toDateTimeLocalInputValue,
} from './routeDisplayUtils';

const AERIAL_ALTITUDE_PRESETS_M: ReadonlyArray<10 | 50 | 80 | 120> = [10, 50, 80, 120];
const MAX_CHECKPOINTS = 18;

type RouteBriefingFormat = 'pdf' | 'docx' | 'html' | 'md' | 'csv';

interface RouteLastExportState {
  result: ExportDeliveryResult;
  data: string | Uint8Array;
  format: ExportFormat;
  title: string;
}

export const RoutePlanningTab: React.FC<RoutePlanningTabProps> = ({
  activeLocation,
  isDark = false,
  onToast,
  onErrorLog,
}) => {
  const { locale, isEn, tr } = useLocale();
  const {
    units,
    windLabel,
    formatWindValue,
    formatTempValue,
    formatWaveValue,
    formatPrecipValue,
  } = useUnits();

  // Route ingestion state
  const [routeName, setRouteName] = useState<string>('');
  const [sourceTag, setSourceTag] = useState<string>('manual');
  const [rawPoints, setRawPoints] = useState<ImportedRoutePoint[]>([]);
  const [rawPointCount, setRawPointCount] = useState<number>(0);
  const [isDrawMode, setIsDrawMode] = useState<boolean>(true);
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(true);
  const [fitTrigger, setFitTrigger] = useState<number>(0);
  const [selectedCheckpointIndex, setSelectedCheckpointIndex] = useState<number | null>(null);

  // Point A -> B corridor input state (Road / quick route builder)
  const [originInput, setOriginInput] = useState<string>('');
  const [destinationInput, setDestinationInput] = useState<string>('');
  const [isTracingAB, setIsTracingAB] = useState<boolean>(false);

  // Saved field tracks state
  const [savedTracks, setSavedTracks] = useState<TrackSession[]>([]);
  const [selectedTrackId, setSelectedTrackId] = useState<string>('');
  const [isLoadingTracks, setIsLoadingTracks] = useState<boolean>(false);

  // Mission category & dynamic parameters
  const [category, setCategory] = useState<RouteMissionCategory>('navigation');
  const [navSpeedKmh, setNavSpeedKmh] = useState<number>(18.5); // ~10 kt
  const [aerialSpeedKmh, setAerialSpeedKmh] = useState<number>(36); // ~19.4 kt / 10 m/s
  const [roadSpeedKmh, setRoadSpeedKmh] = useState<number>(80); // 80 km/h rodovia
  const [aerialAltitudeM, setAerialAltitudeM] = useState<number>(80);
  const [departureInput, setDepartureInput] = useState<string>(() =>
    buildDefaultDepartureInputValue(),
  );

  // 4D forecast & error state
  const [forecastResult, setForecastResult] = useState<RouteForecast4DResult | null>(null);
  const [isComputing, setIsComputing] = useState<boolean>(false);
  const [computeError, setComputeError] = useState<string | null>(null);

  // NOAA Kp geomagnetic index for Aerial mode
  const [kpDataset, setKpDataset] = useState<KpIndexDataset>(() => {
    const cached = loadCachedKpDataset();
    return cached ?? buildFallbackKpDataset();
  });
  const hasFetchedKpRef = useRef<boolean>(false);

  // Briefing export banner state
  const [lastExport, setLastExport] = useState<RouteLastExportState | null>(null);

  // Derived checkpoints (always <= 18 checkpoints, preserving P1 and Pn)
  const checkpoints = useMemo(
    () => buildCheckpointsFromPoints(rawPoints, MAX_CHECKPOINTS),
    [rawPoints],
  );

  const totalDistanceKm = useMemo(
    () => (checkpoints.length > 0 ? checkpoints[checkpoints.length - 1]!.cumulativeDistanceKm : 0),
    [checkpoints],
  );

  const activeSpeedKmh =
    category === 'navigation'
      ? navSpeedKmh
      : category === 'road'
        ? roadSpeedKmh
        : aerialSpeedKmh;

  const estimatedDurationHours = useMemo(() => {
    if (totalDistanceKm <= 0 || activeSpeedKmh <= 0) return 0;
    return totalDistanceKm / activeSpeedKmh;
  }, [activeSpeedKmh, totalDistanceKm]);

  const displayedSpeed = useMemo(() => {
    const converted = convertWindSpeed(activeSpeedKmh, units.wind);
    return converted !== null ? Number(converted.toFixed(1)) : activeSpeedKmh;
  }, [activeSpeedKmh, units.wind]);

  const speedMinDisplay = useMemo(
    () => Number((convertWindSpeed(1, units.wind) ?? 1).toFixed(1)),
    [units.wind],
  );
  const speedMaxDisplay = useMemo(
    () => Number((convertWindSpeed(300, units.wind) ?? 300).toFixed(0)),
    [units.wind],
  );

  const effectiveKp = useMemo(() => {
    const manual = loadManualKpOverride();
    if (manual.enabled) {
      return {
        kp: manual.kpValue,
        classification: classifyKpScale(manual.kpValue),
        isManual: true,
      };
    }
    return {
      kp: kpDataset.currentKp,
      classification: kpDataset.classification,
      isManual: false,
    };
  }, [kpDataset]);

  // Load saved GPS TrackSessions from Dexie on mount
  const loadSavedTracksList = useCallback(async () => {
    setIsLoadingTracks(true);
    try {
      const tracks = await getTrackSessions();
      const usable = tracks.filter((t) => Array.isArray(t.points) && t.points.length >= 2);
      setSavedTracks(usable);
      if (usable.length > 0) {
        setSelectedTrackId((prev) =>
          prev && usable.some((u) => u.id === prev) ? prev : usable[0]!.id,
        );
      } else {
        setSelectedTrackId('');
      }
    } catch {
      setSavedTracks([]);
    } finally {
      setIsLoadingTracks(false);
    }
  }, []);

  useEffect(() => {
    void loadSavedTracksList();
  }, [loadSavedTracksList]);

  // Fetch NOAA Kp non-blockingly when Aerial mode is active
  useEffect(() => {
    if (category !== 'aerial' || hasFetchedKpRef.current) {
      return;
    }
    hasFetchedKpRef.current = true;
    let cancelled = false;
    void fetchNoaaKpIndex()
      .then((dataset) => {
        if (!cancelled) {
          setKpDataset(dataset);
        }
      })
      .catch(() => {
        // Fallback silencioso já carregado
      });
    return () => {
      cancelled = true;
    };
  }, [category]);

  // Ingestion Path 1: File upload (.gpx, .kml, .kmz, .geojson, .json, .csv)
  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    void safeAction(
      async () => {
        const content = await readUploadedRouteFile(file);
        const parsed = await parseRouteFileContent(file.name, content);
        const built = buildCheckpointsFromPoints(parsed.points, MAX_CHECKPOINTS);

        setRouteName(parsed.name);
        setSourceTag(parsed.format.toUpperCase());
        setRawPoints(parsed.points);
        setRawPointCount(parsed.rawPointCount);
        setForecastResult(null);
        setComputeError(null);
        setLastExport(null);
        setSelectedCheckpointIndex(null);
        setIsDrawMode(false);
        setFitTrigger((c) => c + 1);

        if (built.length < 2) {
          onToast?.({
            type: 'warning',
            title: tr('Rota importada com menos de 2 pontos', 'Route imported with fewer than 2 points'),
            message: tr(
              'Adicione mais pontos no mapa para calcular a previsão 4D.',
              'Add more points on the map to compute the 4D forecast.',
            ),
          });
        } else {
          onToast?.({
            type: 'success',
            title: tr('Rota importada com sucesso', 'Route imported successfully'),
            message: tr(
              `${parsed.name}: ${parsed.rawPointCount} pts → ${built.length} checkpoints (${formatRouteDistance(parsed.totalDistanceKm, category, units.wind)}).`,
              `${parsed.name}: ${parsed.rawPointCount} pts → ${built.length} checkpoints (${formatRouteDistance(parsed.totalDistanceKm, category, units.wind)}).`,
            ),
          });
        }
      },
      {
        actionKey: 'import_route_file',
        moduleName: 'RoutePlanningTab',
        errorTitle: tr('Erro ao importar arquivo de rota', 'Failed to import route file'),
        onToast,
        onErrorLog,
      },
    );
  };

  // Ingestion Path 2: Manual map click builder
  const handleAddMapPoint = useCallback(
    (lat: number, lon: number) => {
      setRawPoints((prev) => {
        const nextIdx = prev.length + 1;
        const next: ImportedRoutePoint[] = [
          ...prev,
          { latitude: lat, longitude: lon, name: `P${nextIdx}` },
        ];
        setRawPointCount(next.length);
        return next;
      });
      setSourceTag('MANUAL');
      setForecastResult(null);
      setComputeError(null);
      setLastExport(null);
    },
    [],
  );

  const handleUndoPoint = (): void => {
    setRawPoints((prev) => {
      if (prev.length === 0) return prev;
      const next = prev.slice(0, -1);
      setRawPointCount(next.length);
      return next;
    });
    setForecastResult(null);
    setComputeError(null);
    setLastExport(null);
    setSelectedCheckpointIndex(null);
  };

  const handleClearRoute = (): void => {
    setRawPoints([]);
    setRawPointCount(0);
    setRouteName('');
    setSourceTag('manual');
    setForecastResult(null);
    setComputeError(null);
    setLastExport(null);
    setSelectedCheckpointIndex(null);
    setIsDrawMode(true);
  };

  const handleLoadQuickExample = (): void => {
    const example = buildQuickExampleRoute(activeLocation, category, isEn);
    setRouteName(example.name);
    setSourceTag(isEn ? 'EXAMPLE' : 'EXEMPLO');
    setRawPoints(example.points);
    setRawPointCount(example.points.length);
    setForecastResult(null);
    setComputeError(null);
    setLastExport(null);
    setSelectedCheckpointIndex(null);
    setIsDrawMode(false);
    setFitTrigger((c) => c + 1);

    onToast?.({
      type: 'info',
      title: tr('Rota de exemplo carregada', 'Example route loaded'),
      message: tr(
        `5 checkpoints criados em ${activeLocation.name}. Toque em "Calcular Previsão 4D da Rota".`,
        `5 checkpoints created around ${activeLocation.name}. Tap "Compute 4D Route Forecast".`,
      ),
    });
  };

  // Ingestion Path 3: Load saved GPS TrackSession from Dexie
  const handleLoadSavedTrack = (): void => {
    const chosen = savedTracks.find((t) => t.id === selectedTrackId);
    if (!chosen || chosen.points.length < 2) {
      onToast?.({
        type: 'warning',
        title: tr('Nenhuma trilha válida selecionada', 'No valid track selected'),
        message: tr(
          'Grave uma trilha GPS no módulo Campo com pelo menos 2 pontos.',
          'Record a GPS track in the Field module with at least 2 points.',
        ),
      });
      return;
    }

    // Estritamente latitude/longitude (altitude sempre via Open-Meteo DEM, nunca GPS)
    const importedPts: ImportedRoutePoint[] = chosen.points.map((pt) => ({
      latitude: pt.latitude,
      longitude: pt.longitude,
    }));
    const built = buildCheckpointsFromPoints(importedPts, MAX_CHECKPOINTS);

    setRouteName(chosen.name || tr('Trilha de Campo', 'Field Track'));
    setSourceTag('TRACK GPS');
    setRawPoints(importedPts);
    setRawPointCount(importedPts.length);
    setForecastResult(null);
    setComputeError(null);
    setLastExport(null);
    setSelectedCheckpointIndex(null);
    setIsDrawMode(false);
    setFitTrigger((c) => c + 1);

    onToast?.({
      type: 'success',
      title: tr('Trilha de campo carregada', 'Field track loaded'),
      message: tr(
        `${chosen.name}: ${importedPts.length} pts → ${built.length} checkpoints.`,
        `${chosen.name}: ${importedPts.length} pts → ${built.length} checkpoints.`,
      ),
    });
  };

  const handleSpeedCommit = (committedDisplay: number | null): void => {
    if (committedDisplay === null || !Number.isFinite(committedDisplay)) return;
    const kmh = Math.max(1, Math.min(300, windSpeedToKmh(committedDisplay, units.wind)));
    if (category === 'navigation') {
      setNavSpeedKmh(Number(kmh.toFixed(2)));
    } else if (category === 'road') {
      setRoadSpeedKmh(Number(kmh.toFixed(2)));
    } else {
      setAerialSpeedKmh(Number(kmh.toFixed(2)));
    }
  };

  const resolveEndpointInput = useCallback(
    async (rawInput: string): Promise<{ lat: number; lon: number; label: string }> => {
      const cleaned = rawInput.trim();
      if (!cleaned) {
        throw new Error(tr('Informe o local ou coordenadas de origem e destino.', 'Enter origin and destination place or coordinates.'));
      }
      if (cleaned.toUpperCase().startsWith('GPS')) {
        return {
          lat: activeLocation.latitude,
          lon: activeLocation.longitude,
          label: activeLocation.name || 'GPS Atual',
        };
      }
      const coordMatch = /^(-?\d+(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d+(?:[.,]\d+)?)(?:\s*\((.+)\))?$/.exec(cleaned);
      if (coordMatch) {
        const lat = Number(coordMatch[1]!.replace(',', '.'));
        const lon = Number(coordMatch[2]!.replace(',', '.'));
        if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
          return {
            lat,
            lon,
            label: coordMatch[3]?.trim() || `${lat.toFixed(3)}, ${lon.toFixed(3)}`,
          };
        }
      }
      const hits = await searchLocationsNominatim(cleaned, { limit: 1 });
      if (!hits.length) {
        throw new Error(
          tr(`Local não encontrado no Nominatim: "${cleaned}"`, `Location not found via Nominatim: "${cleaned}"`),
        );
      }
      const top = hits[0]!;
      return { lat: top.latitude, lon: top.longitude, label: top.name };
    },
    [activeLocation.latitude, activeLocation.longitude, activeLocation.name, tr],
  );

  const handleUseGpsOrigin = (): void => {
    setOriginInput(
      `${activeLocation.latitude.toFixed(4)}, ${activeLocation.longitude.toFixed(4)} (${activeLocation.name})`,
    );
  };

  const handleTracePointAToPointB = (): void => {
    void safeAction(
      async () => {
        const originText = originInput.trim() || `${activeLocation.latitude.toFixed(4)}, ${activeLocation.longitude.toFixed(4)} (${activeLocation.name})`;
        if (!originInput.trim()) {
          setOriginInput(originText);
        }
        const origin = await resolveEndpointInput(originText);
        const dest = await resolveEndpointInput(destinationInput);
        const pts = interpolatePointAToPointB(origin, dest, 8, isEn);
        const built = buildCheckpointsFromPoints(pts, MAX_CHECKPOINTS);

        setRouteName(`${origin.label} → ${dest.label}`);
        setSourceTag('A → B');
        setRawPoints(pts);
        setRawPointCount(pts.length);
        setForecastResult(null);
        setComputeError(null);
        setLastExport(null);
        setSelectedCheckpointIndex(null);
        setIsDrawMode(false);
        setFitTrigger((c) => c + 1);

        onToast?.({
          type: 'success',
          title: tr('Rota A → B traçada', 'Point A → B route traced'),
          message: tr(
            `${built.length} checkpoints criados (${formatRouteDistance(built[built.length - 1]?.cumulativeDistanceKm ?? 0, category, units.wind)}).`,
            `${built.length} checkpoints created (${formatRouteDistance(built[built.length - 1]?.cumulativeDistanceKm ?? 0, category, units.wind)}).`,
          ),
        });
      },
      {
        actionKey: 'trace_route_ab',
        moduleName: 'RoutePlanningTab',
        errorTitle: tr('Falha ao traçar rota A → B', 'Failed to trace Point A → B route'),
        onLoadingChange: setIsTracingAB,
        onToast,
        onErrorLog,
      },
    );
  };

  const handleSelectQuickDeparture = (preset: 'now' | 'plus3h' | 'plus6h' | 'tomorrow07'): void => {
    const d = new Date();
    if (preset === 'now') {
      d.setSeconds(0, 0);
    } else if (preset === 'plus3h') {
      d.setHours(d.getHours() + 3, 0, 0, 0);
    } else if (preset === 'plus6h') {
      d.setHours(d.getHours() + 6, 0, 0, 0);
    } else {
      d.setDate(d.getDate() + 1);
      d.setHours(7, 0, 0, 0);
    }
    setDepartureInput(toDateTimeLocalInputValue(d));
  };

  // Compute 4D Route Forecast
  const handleCompute4D = (): void => {
    if (checkpoints.length < 2) {
      const msg = tr(
        'Adicione pelo menos 2 checkpoints (importe um arquivo, desenhe no mapa ou clique em "Exemplo Rápido").',
        'Add at least 2 checkpoints (import a file, draw on the map, or tap "Quick Example").',
      );
      setComputeError(msg);
      onToast?.({
        type: 'warning',
        title: tr('Rota incompleta', 'Incomplete route'),
        message: msg,
      });
      return;
    }

    setComputeError(null);

    void safeAction(
      async () => {
        const departureUnix = parseDateTimeLocalToUnix(departureInput);
        const effectiveName =
          routeName.trim() ||
          (category === 'navigation'
            ? tr(`Rota Náutica — ${activeLocation.name}`, `Marine Route — ${activeLocation.name}`)
            : category === 'road'
              ? tr(`Rota em Terra — ${activeLocation.name}`, `Road Route — ${activeLocation.name}`)
              : tr(`Rota Aérea — ${activeLocation.name}`, `Aerial Route — ${activeLocation.name}`));

        const result = await fetch4DRouteForecast({
          routeName: effectiveName,
          category,
          checkpoints,
          departureUnix,
          avgSpeedKmh: activeSpeedKmh,
          altitudeM: category === 'aerial' ? aerialAltitudeM : 10,
        });

        setForecastResult(result);
        setLastExport(null);
        setIsDrawMode(false);
        setSelectedCheckpointIndex(result.worstCheckpointIndex);
        setFitTrigger((c) => c + 1);

        onToast?.({
          type: result.overallStatus === 'red' ? 'warning' : 'success',
          title: tr('Previsão 4D da rota concluída', '4D route forecast ready'),
          message: tr(
            `${result.checkpoints.length} checkpoints analisados • Status: ${formatRouteStatusLabel(result.overallStatus, false)}.`,
            `${result.checkpoints.length} checkpoints analyzed • Status: ${formatRouteStatusLabel(result.overallStatus, true)}.`,
          ),
        });
      },
      {
        actionKey: 'compute_route_4d_forecast',
        moduleName: 'RoutePlanningTab',
        errorTitle: tr(
          'Não foi possível calcular a previsão 4D da rota',
          'Failed to compute 4D route forecast',
        ),
        onLoadingChange: setIsComputing,
        onError: (err) => {
          setComputeError(
            tr(
              `Falha ao consultar Open-Meteo (verifique conexão ou tente novamente): ${err.message}`,
              `Failed to query Open-Meteo (check connectivity or retry): ${err.message}`,
            ),
          );
        },
        onToast,
        onErrorLog,
      },
    );
  };

  // Export 4D Briefing in 5 formats
  const handleExportBriefing = (format: RouteBriefingFormat): void => {
    if (!forecastResult) return;

    void safeAction(
      async () => {
        const slug = slugifyRouteFilename(forecastResult.routeName);
        const dateTag = forecastResult.departureIso.slice(0, 10);
        const base = `fieldcast-rota-4d-${slug}-${dateTag}`;
        const title = `FieldCast 4D — ${forecastResult.routeName} (${format.toUpperCase()})`;

        let filename: string;
        let content: string | Uint8Array;

        if (format === 'pdf') {
          filename = `${base}.pdf`;
          content = generateRouteBriefingPdfBytes(forecastResult, locale);
        } else if (format === 'docx') {
          filename = `${base}.docx`;
          content = generateRouteBriefingDocxBytes(forecastResult, locale);
        } else if (format === 'html') {
          filename = `${base}.html`;
          content = formatRouteBriefingHtml(forecastResult, locale);
        } else if (format === 'md') {
          filename = `${base}.md`;
          content = formatRouteBriefingMarkdown(forecastResult, locale);
        } else {
          filename = `${base}.csv`;
          content = formatRouteBriefingCsv(forecastResult);
        }

        const delivered = await exportAndDeliverFile({
          filename,
          content,
          format,
          title,
          text: tr(
            `Briefing Meteorológico de Rota 4D (${format.toUpperCase()}) — ${forecastResult.routeName}`,
            `4D Route Weather Briefing (${format.toUpperCase()}) — ${forecastResult.routeName}`,
          ),
          preferNativeShare: false,
        });

        setLastExport({
          result: delivered,
          data: content,
          format,
          title,
        });

        onToast?.({
          type: 'success',
          title: tr(`Briefing 4D salvo (${format.toUpperCase()})`, `4D Briefing saved (${format.toUpperCase()})`),
          message: tr(
            `Salvo em ${delivered.savedPathDisplay} (${(delivered.byteLength / 1024).toFixed(1)} KB).`,
            `Saved to ${delivered.savedPathDisplay} (${(delivered.byteLength / 1024).toFixed(1)} KB).`,
          ),
        });
      },
      {
        actionKey: `export_route_4d_${format}`,
        moduleName: 'RoutePlanningTab',
        errorTitle: tr(
          `Erro ao exportar briefing (${format.toUpperCase()})`,
          `Failed to export briefing (${format.toUpperCase()})`,
        ),
        onToast,
        onErrorLog,
      },
    );
  };

  const handleShareLastExport = (): void => {
    if (!lastExport) return;

    void safeAction(
      async () => {
        const shared = await shareDeliveredPayload({
          filename: lastExport.result.filename,
          format: lastExport.format,
          data: lastExport.data,
          title: lastExport.title,
          uri: lastExport.result.uri,
        });

        onToast?.({
          type: shared ? 'success' : 'info',
          title: shared
            ? tr('Folha de compartilhamento aberta', 'Share sheet opened')
            : tr('Arquivo salvo localmente', 'File downloaded locally'),
          message: lastExport.result.savedPathDisplay,
        });
      },
      {
        actionKey: 'share_route_4d_briefing',
        moduleName: 'RoutePlanningTab',
        errorTitle: tr('Erro ao compartilhar briefing 4D', 'Failed to share 4D briefing'),
        onToast,
        onErrorLog,
      },
    );
  };

  // Summary metrics derived from forecastResult
  const summaryStats = useMemo(() => {
    if (!forecastResult) return null;
    const cps = forecastResult.checkpoints;

    let maxWindKmh: number | null = null;
    let maxGustKmh: number | null = null;
    let maxWaveM: number | null = null;
    let maxTideMslM: number | null = null;
    let minTideMslM: number | null = null;
    let maxRainProb: number | null = null;
    let minVisKm: number | null = null;
    let maxShear: number | null = null;
    let maxCape: number | null = null;
    let maxLowCloud: number | null = null;
    let headwindCount = 0;
    let crosswindCount = 0;
    let tailwindCount = 0;

    for (const cp of cps) {
      if (cp.operationalWindKmh !== null) {
        maxWindKmh = maxWindKmh === null ? cp.operationalWindKmh : Math.max(maxWindKmh, cp.operationalWindKmh);
      }
      if (cp.windGusts10mKmh !== null) {
        maxGustKmh = maxGustKmh === null ? cp.windGusts10mKmh : Math.max(maxGustKmh, cp.windGusts10mKmh);
      }
      if (cp.waveHeightM !== null) {
        maxWaveM = maxWaveM === null ? cp.waveHeightM : Math.max(maxWaveM, cp.waveHeightM);
      }
      if (cp.seaLevelHeightMslM !== null) {
        maxTideMslM = maxTideMslM === null ? cp.seaLevelHeightMslM : Math.max(maxTideMslM, cp.seaLevelHeightMslM);
        minTideMslM = minTideMslM === null ? cp.seaLevelHeightMslM : Math.min(minTideMslM, cp.seaLevelHeightMslM);
      }
      if (cp.precipitationProbabilityPct !== null) {
        maxRainProb =
          maxRainProb === null
            ? cp.precipitationProbabilityPct
            : Math.max(maxRainProb, cp.precipitationProbabilityPct);
      }
      if (cp.visibilityM !== null) {
        const km = cp.visibilityM / 1000;
        minVisKm = minVisKm === null ? km : Math.min(minVisKm, km);
      }
      if (cp.windShearKtPer100ft !== null) {
        maxShear = maxShear === null ? cp.windShearKtPer100ft : Math.max(maxShear, cp.windShearKtPer100ft);
      }
      if (cp.capeJkg !== null) {
        maxCape = maxCape === null ? cp.capeJkg : Math.max(maxCape, cp.capeJkg);
      }
      if (cp.cloudCoverLowPct !== null) {
        maxLowCloud = maxLowCloud === null ? cp.cloudCoverLowPct : Math.max(maxLowCloud, cp.cloudCoverLowPct);
      }
      if (cp.relativeWind?.classification === 'headwind') headwindCount += 1;
      else if (cp.relativeWind?.classification === 'crosswind') crosswindCount += 1;
      else if (cp.relativeWind?.classification === 'tailwind') tailwindCount += 1;
    }

    const dominantRelWind =
      headwindCount >= crosswindCount && headwindCount >= tailwindCount && headwindCount > 0
        ? tr('Predomínio de Proa', 'Mostly Headwind')
        : tailwindCount >= crosswindCount && tailwindCount > 0
          ? tr('Predomínio de Popa', 'Mostly Tailwind')
          : crosswindCount > 0
            ? tr('Predomínio de Través', 'Mostly Crosswind')
            : '—';

    return {
      maxWindKmh,
      maxGustKmh,
      maxWaveM,
      maxTideMslM,
      minTideMslM,
      maxRainProb,
      minVisKm,
      maxShear,
      maxCape,
      maxLowCloud,
      dominantRelWind,
      worstCheckpoint: cps[forecastResult.worstCheckpointIndex] ?? cps[0] ?? null,
    };
  }, [forecastResult, tr]);

  const activeModeForDisplay = forecastResult?.category ?? category;
  const overallStyle = forecastResult ? getStatusBadgeClasses(forecastResult.overallStatus) : null;

  return (
    <section
      data-testid="route-planning-tab"
      aria-label={tr('Planejamento de Rotas 4D', '4D Route Planning')}
      className="space-y-4"
    >
      {/* Cabeçalho Compacto: Título, Seletor 3 Modos & Botão Calcular 4D */}
      <div className="rounded-2xl border border-slate-200/90 dark:border-sky-800/70 bg-white dark:bg-[#132a47] p-3.5 sm:p-4 shadow-sm space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="p-2 rounded-xl bg-[#0080cd]/15 text-[#0080cd] dark:text-sky-300 shrink-0">
              <Route className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white">
                  {tr('Planejamento de Rotas 4D', '4D Spatio-Temporal Route Planning')}
                </h2>
                <HelpPopover topic="route_planning_4d" align="left" />
              </div>
              <p className="text-xs text-slate-600 dark:text-sky-200/80 mt-0.5">
                {tr(
                  'Previsão ponto a ponto no ETA exato para carro (Ponto A → B), navegação marítima e operações aéreas.',
                  'Point-by-point ETA weather forecast for road trips (Point A → B), marine navigation, and aerial ops.',
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              data-testid="route-ingestion-summary"
              className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-[#0f243d] border border-slate-200 dark:border-sky-800 text-xs font-semibold text-slate-700 dark:text-sky-200"
            >
              <span className="uppercase mr-1.5 opacity-75">{sourceTag}</span>
              {rawPointCount > checkpoints.length
                ? `${rawPointCount} pts → ${checkpoints.length} checkpoints`
                : `${checkpoints.length}/${MAX_CHECKPOINTS} pts`}
            </span>
            {totalDistanceKm > 0 && (
              <span className="px-2.5 py-1.5 rounded-xl bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 text-xs font-bold text-[#0080cd] dark:text-sky-300">
                {formatRouteDistance(totalDistanceKm, category, units.wind)}
              </span>
            )}
            <button
              type="button"
              data-testid="compute-route-4d-btn"
              disabled={isComputing}
              onClick={handleCompute4D}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[#0080cd] hover:bg-[#0369a1] disabled:opacity-60 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm transition-colors shrink-0"
            >
              <RefreshCw
                className={`w-4 h-4 ${isComputing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>
                {isComputing
                  ? tr('Calculando Previsão 4D...', 'Computing 4D Forecast...')
                  : tr('Calcular Previsão 4D da Rota', 'Compute 4D Route Forecast')}
              </span>
            </button>
          </div>
        </div>

        {/* 3 Modalidades: Carro/Terra | Navegação | Aéreo */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <button
            type="button"
            data-testid="planner-mode-road"
            aria-pressed={category === 'road'}
            onClick={() => {
              setCategory('road');
              setForecastResult(null);
            }}
            className={`min-h-[46px] px-3 py-2 rounded-xl border text-left flex items-center gap-2.5 transition-all ${
              category === 'road'
                ? 'bg-[#0080cd] text-white border-[#0080cd] shadow-sm'
                : 'bg-slate-50 dark:bg-[#0f243d] text-slate-800 dark:text-slate-100 border-slate-200 dark:border-sky-800 hover:bg-sky-50 dark:hover:bg-sky-900/40'
            }`}
          >
            <Car className="w-4 h-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <div className="text-xs font-bold truncate">
                {tr('Carro / Terra (A → B)', 'Car / Road (A → B)')}
              </div>
              <div
                className={`text-[10px] truncate ${
                  category === 'road' ? 'text-sky-100' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {tr('Chuva, neblina, rajada & DEM', 'Rain, fog, gusts & DEM')}
              </div>
            </div>
          </button>

          <button
            type="button"
            data-testid="planner-mode-navigation"
            aria-pressed={category === 'navigation'}
            onClick={() => {
              setCategory('navigation');
              setForecastResult(null);
            }}
            className={`min-h-[46px] px-3 py-2 rounded-xl border text-left flex items-center gap-2.5 transition-all ${
              category === 'navigation'
                ? 'bg-[#0080cd] text-white border-[#0080cd] shadow-sm'
                : 'bg-slate-50 dark:bg-[#0f243d] text-slate-800 dark:text-slate-100 border-slate-200 dark:border-sky-800 hover:bg-sky-50 dark:hover:bg-sky-900/40'
            }`}
          >
            <Anchor className="w-4 h-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <div className="text-xs font-bold truncate">
                {tr('Navegação (Marítima / Fluvial)', 'Navigation (Marine / River)')}
              </div>
              <div
                className={`text-[10px] truncate ${
                  category === 'navigation' ? 'text-sky-100' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {tr('Ondas Hs, corrente & maré MSL', 'Waves Hs, current & MSL tide')}
              </div>
            </div>
          </button>

          <button
            type="button"
            data-testid="planner-mode-aerial"
            aria-pressed={category === 'aerial'}
            onClick={() => {
              setCategory('aerial');
              setForecastResult(null);
            }}
            className={`min-h-[46px] px-3 py-2 rounded-xl border text-left flex items-center gap-2.5 transition-all ${
              category === 'aerial'
                ? 'bg-[#0080cd] text-white border-[#0080cd] shadow-sm'
                : 'bg-slate-50 dark:bg-[#0f243d] text-slate-800 dark:text-slate-100 border-slate-200 dark:border-sky-800 hover:bg-sky-50 dark:hover:bg-sky-900/40'
            }`}
          >
            <Plane className="w-4 h-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <div className="text-xs font-bold truncate">
                {tr('Aéreo (Drone / Voo 10–1000m)', 'Aerial (Drone / Flight 10–1000m)')}
              </div>
              <div
                className={`text-[10px] truncate ${
                  category === 'aerial' ? 'text-sky-100' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {tr('Vento altitude, Shear, nuvens & Kp', 'Altitude wind, Shear, clouds & Kp')}
              </div>
            </div>
          </button>
        </div>

        {computeError && (
          <div
            role="alert"
            data-testid="route-error-banner"
            className="rounded-xl border border-rose-300 dark:border-rose-700/70 bg-rose-50 dark:bg-rose-950/40 px-4 py-2.5 flex items-start gap-2.5 text-xs text-rose-900 dark:text-rose-200"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
            <span>{computeError}</span>
          </div>
        )}
      </div>

      {/* Mapa Principal Hero com Painel Lateral Retrátil (Sidebar Overlay no Mapa) */}
      <ModuleErrorBoundary
        moduleName={tr('Mapa 4D de Rotas', '4D Route Map')}
        onErrorLog={onErrorLog}
      >
        <RouteMapCanvas
          centerLat={activeLocation.latitude}
          centerLon={activeLocation.longitude}
          checkpoints={checkpoints}
          forecastResult={forecastResult}
          category={activeModeForDisplay}
          isDrawMode={isDrawMode}
          isDark={isDark}
          selectedCheckpointIndex={selectedCheckpointIndex}
          fitTrigger={fitTrigger}
          onAddMapPoint={handleAddMapPoint}
          onSelectCheckpoint={setSelectedCheckpointIndex}
          overlayChildren={
            <>
              {/* Botão flutuante para abrir/fechar o painel lateral dentro do mapa */}
              {!isSidebarOpen && (
                <button
                  type="button"
                  data-testid="route-sidebar-toggle"
                  aria-expanded={false}
                  onClick={() => setIsSidebarOpen(true)}
                  className="pointer-events-auto absolute top-3 left-3 z-[520] min-h-[44px] px-3.5 py-2 rounded-xl bg-white/95 dark:bg-[#0f243d]/95 hover:bg-sky-50 dark:hover:bg-sky-900 text-slate-900 dark:text-white border border-slate-300 dark:border-sky-700 shadow-lg text-xs font-extrabold inline-flex items-center gap-2 transition-colors"
                >
                  <PanelLeftOpen className="w-4 h-4 text-[#0080cd] dark:text-sky-400" aria-hidden="true" />
                  <span>{tr('Config & Rotas', 'Config & Routes')}</span>
                </button>
              )}

              {/* Sidebar Panel Retrátil (nunca desmontado para manter todos os testids acessíveis) */}
              <aside
                data-testid="route-sidebar-drawer"
                aria-hidden={!isSidebarOpen}
                className={`pointer-events-auto absolute top-2 bottom-2 left-2 w-[310px] sm:w-[350px] max-w-[calc(100%-1rem)] rounded-2xl border border-slate-200/95 dark:border-sky-700/80 bg-white/95 dark:bg-[#0f243d]/95 backdrop-blur-md shadow-2xl flex flex-col transition-transform duration-200 ease-out z-[530] ${
                  isSidebarOpen ? 'translate-x-0' : '-translate-x-[112%] pointer-events-none'
                }`}
              >
                <div className="px-3 py-2 border-b border-slate-200 dark:border-sky-800 flex items-center justify-between gap-2 shrink-0">
                  <span className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                    {tr('Configuração & Traçado da Rota', 'Route Setup & Waypoints')}
                  </span>
                  <button
                    type="button"
                    data-testid={isSidebarOpen ? 'route-sidebar-toggle' : undefined}
                    aria-expanded={isSidebarOpen}
                    onClick={() => setIsSidebarOpen((prev) => !prev)}
                    className="min-h-[44px] min-w-[44px] px-2.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-sky-100 dark:hover:bg-sky-900 text-slate-700 dark:text-sky-200 text-xs font-bold inline-flex items-center justify-center gap-1"
                    title={tr('Recolher painel lateral', 'Collapse sidebar')}
                  >
                    <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
                  {/* Bloco Ponto A -> Ponto B (Nominatim + GPS) */}
                  <div className="rounded-xl border border-sky-200/80 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/35 p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-[#0080cd]" aria-hidden="true" />
                        {tr('Ponto A → Ponto B', 'Point A → Point B')}
                      </span>
                      <button
                        type="button"
                        onClick={handleUseGpsOrigin}
                        className="min-h-[34px] px-2 py-1 rounded-lg bg-white dark:bg-slate-900 border border-sky-300 dark:border-sky-700 text-[11px] font-bold text-[#0080cd] dark:text-sky-300 hover:bg-sky-100"
                      >
                        {tr('Usar GPS em A', 'Use GPS as A')}
                      </button>
                    </div>
                    <input
                      type="text"
                      data-testid="route-origin-input"
                      value={originInput}
                      onChange={(e) => setOriginInput(e.target.value)}
                      placeholder={tr('Ponto A (cidade ou lat, lon)', 'Point A (city or lat, lon)')}
                      aria-label={tr('Origem Ponto A', 'Origin Point A')}
                      className="w-full min-h-[44px] px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-sky-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0080cd]/40"
                    />
                    <input
                      type="text"
                      data-testid="route-destination-input"
                      value={destinationInput}
                      onChange={(e) => setDestinationInput(e.target.value)}
                      placeholder={tr('Ponto B (cidade ou lat, lon)', 'Point B (city or lat, lon)')}
                      aria-label={tr('Destino Ponto B', 'Destination Point B')}
                      className="w-full min-h-[44px] px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-sky-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0080cd]/40"
                    />
                    <button
                      type="button"
                      data-testid="route-trace-ab-btn"
                      disabled={isTracingAB}
                      onClick={handleTracePointAToPointB}
                      className="min-h-[44px] w-full px-3 py-1.5 rounded-xl bg-[#0080cd] hover:bg-[#0369a1] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Navigation className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {isTracingAB
                          ? tr('Buscando locais...', 'Resolving places...')
                          : tr('Traçar A → B', 'Trace A → B')}
                      </span>
                    </button>
                  </div>

                  {/* Nome da Rota */}
                  <div className="space-y-1">
                    <label
                      htmlFor="route-name-input"
                      className="text-[11px] font-bold text-slate-700 dark:text-sky-200"
                    >
                      {tr('Nome da Rota', 'Route Name')}
                    </label>
                    <input
                      id="route-name-input"
                      type="text"
                      data-testid="route-name-input"
                      value={routeName}
                      onChange={(e) => setRouteName(e.target.value)}
                      placeholder={tr(`Ex.: Rota ${activeLocation.name}`, `E.g. Route ${activeLocation.name}`)}
                      className="w-full min-h-[44px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-sky-700 bg-slate-50 dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#0080cd]/40"
                    />
                  </div>

                  {/* Velocidade Média & ETD */}
                  <div className="grid grid-cols-1 gap-2.5">
                    <div className="rounded-xl border border-slate-200 dark:border-sky-800 bg-slate-50/80 dark:bg-slate-900/70 p-2.5 space-y-1.5">
                      <label
                        htmlFor="route-speed-input"
                        className="text-[11px] font-bold text-slate-800 dark:text-white flex items-center justify-between gap-2"
                      >
                        <span>
                          {category === 'navigation'
                            ? tr('Velocidade da Embarcação', 'Vessel Speed')
                            : category === 'road'
                              ? tr('Velocidade Média na Estrada', 'Average Road Speed')
                              : tr('Velocidade de Voo', 'Flight Speed')}
                        </span>
                        <span className="font-mono text-[#0080cd] dark:text-sky-300">
                          {windLabel}
                        </span>
                      </label>
                      <NumericInput
                        id="route-speed-input"
                        data-testid="route-speed-input"
                        value={displayedSpeed}
                        min={speedMinDisplay}
                        max={speedMaxDisplay}
                        decimals={1}
                        allowEmpty={false}
                        fallbackValue={displayedSpeed}
                        onCommit={handleSpeedCommit}
                        className="w-full min-h-[44px] px-3 py-1.5 rounded-xl border border-slate-300 dark:border-sky-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-900 dark:text-white"
                      />
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center justify-between">
                        <span>
                          {units.wind === 'kt'
                            ? `≈ ${activeSpeedKmh.toFixed(1)} km/h`
                            : `≈ ${(activeSpeedKmh / 1.852).toFixed(1)} kt`}
                        </span>
                        {estimatedDurationHours > 0 && (
                          <span className="font-semibold text-slate-700 dark:text-sky-200">
                            {tr('Duração:', 'Est.:')} {formatDurationCompact(estimatedDurationHours, isEn)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 dark:border-sky-800 bg-slate-50/80 dark:bg-slate-900/70 p-2.5 space-y-1.5">
                      <label
                        htmlFor="route-etd-input"
                        className="text-[11px] font-bold text-slate-800 dark:text-white flex items-center gap-1.5"
                      >
                        <Clock className="w-3.5 h-3.5 text-[#0080cd]" aria-hidden="true" />
                        <span>{tr('Partida Estimada (ETD)', 'Estimated Departure (ETD)')}</span>
                      </label>
                      <input
                        id="route-etd-input"
                        data-testid="route-etd-input"
                        type="datetime-local"
                        value={departureInput}
                        onChange={(e) => setDepartureInput(e.target.value)}
                        className="w-full min-h-[44px] px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-sky-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white"
                      />
                      <div className="grid grid-cols-4 gap-1">
                        {(
                          [
                            ['now', tr('Agora', 'Now')],
                            ['plus3h', '+3h'],
                            ['plus6h', '+6h'],
                            ['tomorrow07', tr('07h', '07h')],
                          ] as const
                        ).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => handleSelectQuickDeparture(key)}
                            className="min-h-[38px] px-1.5 py-1 rounded-lg text-[10px] font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-sky-800 text-slate-700 dark:text-sky-200 hover:bg-sky-50"
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Controles específicos de Altitude Aérea + NOAA Kp */}
                  {category === 'aerial' && (
                    <div className="rounded-xl border border-slate-200 dark:border-sky-800 bg-slate-50/80 dark:bg-slate-900/70 p-2.5 space-y-2">
                      <div className="flex items-center justify-between">
                        <label
                          htmlFor="aerial-altitude-input"
                          className="text-[11px] font-bold text-slate-800 dark:text-white"
                        >
                          {tr('Altitude de Voo (AGL)', 'Flight Altitude (AGL)')}
                        </label>
                        <span
                          data-testid="route-kp-badge"
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            getStatusBadgeClasses(effectiveKp.classification.severity).pill
                          }`}
                        >
                          <Zap className="w-3 h-3" aria-hidden="true" />
                          Kp {effectiveKp.kp.toFixed(1)}
                        </span>
                      </div>
                      <div className="grid grid-cols-4 gap-1">
                        {AERIAL_ALTITUDE_PRESETS_M.map((alt) => {
                          const isSelected = aerialAltitudeM === alt;
                          return (
                            <button
                              key={alt}
                              type="button"
                              data-testid={`aerial-alt-preset-${alt}`}
                              aria-pressed={isSelected}
                              onClick={() => setAerialAltitudeM(alt)}
                              className={`min-h-[40px] rounded-lg text-[11px] font-bold border transition-colors ${
                                isSelected
                                  ? 'bg-[#0080cd] text-white border-[#0080cd]'
                                  : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-sky-700'
                              }`}
                            >
                              {alt}m
                            </button>
                          );
                        })}
                      </div>
                      <div className="flex items-center gap-2">
                        <NumericInput
                          id="aerial-altitude-input"
                          data-testid="aerial-altitude-input"
                          value={aerialAltitudeM}
                          min={10}
                          max={1000}
                          decimals={0}
                          allowEmpty={false}
                          fallbackValue={100}
                          onValueChange={(_raw, parsed) => {
                            if (parsed !== null && parsed >= 10 && parsed <= 1000) {
                              setAerialAltitudeM(Math.round(parsed));
                            }
                          }}
                          onCommit={(val) => {
                            if (val !== null) {
                              setAerialAltitudeM(Math.max(10, Math.min(1000, Math.round(val))));
                            }
                          }}
                          className="w-24 min-h-[44px] px-2.5 py-1 rounded-xl border border-slate-300 dark:border-sky-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-900 dark:text-white"
                        />
                        <span className="text-[10px] text-slate-500 dark:text-slate-300">
                          {tr('10–1.000 m AGL', '10–1,000 m AGL')}
                          {units.wave === 'ft'
                            ? ` (${Math.round(convertWaveHeight(aerialAltitudeM, 'ft') ?? aerialAltitudeM * 3.28084)} ft)`
                            : ''}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Importar GPX/KML/KMZ/GeoJSON/CSV & Desenhar no Mapa */}
                  <div className="rounded-xl border border-slate-200 dark:border-sky-800 bg-slate-50/80 dark:bg-slate-900/70 p-2.5 space-y-2">
                    <label className="min-h-[44px] w-full px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 dark:bg-[#0080cd] dark:hover:bg-[#0369a1] text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors">
                      <Upload className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>{tr('Importar GPX / KML / KMZ / CSV', 'Import GPX / KML / KMZ / CSV')}</span>
                      <input
                        type="file"
                        data-testid="route-file-input"
                        accept=".gpx,.kml,.kmz,.geojson,.json,.csv"
                        onChange={handleFileUpload}
                        className="sr-only"
                      />
                    </label>

                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        data-testid="route-draw-mode-btn"
                        aria-pressed={isDrawMode}
                        onClick={() => setIsDrawMode((prev) => !prev)}
                        className={`min-h-[44px] px-2 py-1 rounded-xl text-[11px] font-bold inline-flex items-center justify-center gap-1 border transition-colors ${
                          isDrawMode
                            ? 'bg-[#0080cd] text-white border-[#0080cd]'
                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-sky-700'
                        }`}
                      >
                        <Pencil className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">{tr('Desenhar', 'Draw Mode')}</span>
                      </button>

                      <button
                        type="button"
                        data-testid="route-quick-example-btn"
                        onClick={handleLoadQuickExample}
                        className="min-h-[44px] px-2 py-1 rounded-xl text-[11px] font-bold inline-flex items-center justify-center gap-1 border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200"
                      >
                        <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">{tr('Exemplo', 'Example')}</span>
                      </button>

                      <button
                        type="button"
                        data-testid="route-undo-point-btn"
                        disabled={rawPoints.length === 0}
                        onClick={handleUndoPoint}
                        className="min-h-[44px] px-2 py-1 rounded-xl text-[11px] font-semibold inline-flex items-center justify-center gap-1 border border-slate-300 dark:border-sky-700 bg-white dark:bg-slate-900 disabled:opacity-45 text-slate-700 dark:text-slate-200"
                      >
                        <Undo2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">{tr('Desfazer', 'Undo')}</span>
                      </button>

                      <button
                        type="button"
                        data-testid="route-clear-btn"
                        disabled={rawPoints.length === 0 && !forecastResult}
                        onClick={handleClearRoute}
                        className="min-h-[44px] px-2 py-1 rounded-xl text-[11px] font-semibold inline-flex items-center justify-center gap-1 border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 disabled:opacity-45 text-rose-700 dark:text-rose-300"
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span className="truncate">{tr('Limpar', 'Clear')}</span>
                      </button>
                    </div>
                  </div>

                  {/* Trilhas GPS Salvas em Campo */}
                  <div className="rounded-xl border border-slate-200 dark:border-sky-800 bg-slate-50/80 dark:bg-slate-900/70 p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-800 dark:text-white flex items-center gap-1.5">
                        <FolderOpen className="w-3.5 h-3.5 text-[#0080cd]" aria-hidden="true" />
                        {tr('Trilhas GPS Salvas', 'Saved GPS Tracks')}
                      </span>
                      <button
                        type="button"
                        onClick={() => void loadSavedTracksList()}
                        aria-label={tr('Atualizar trilhas salvas', 'Refresh saved tracks')}
                        className="min-h-[36px] min-w-[36px] p-1 rounded-lg text-slate-500 hover:text-[#0080cd]"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isLoadingTracks ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                    {savedTracks.length > 0 ? (
                      <div className="space-y-1.5">
                        <select
                          data-testid="route-saved-track-select"
                          value={selectedTrackId}
                          onChange={(e) => setSelectedTrackId(e.target.value)}
                          aria-label={tr('Selecionar trilha GPS salva', 'Select saved GPS track')}
                          className="w-full min-h-[44px] px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-sky-700 bg-white dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-100"
                        >
                          {savedTracks.map((trk) => (
                            <option key={trk.id} value={trk.id}>
                              {trk.name} ({trk.points.length} pts · {trk.totalDistanceKm.toFixed(1)} km)
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          data-testid="route-load-track-btn"
                          onClick={handleLoadSavedTrack}
                          className="min-h-[44px] w-full px-3 py-1.5 rounded-xl border border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-sky-950/60 text-sky-900 dark:text-sky-200 text-xs font-bold inline-flex items-center justify-center gap-1.5"
                        >
                          <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{tr('Carregar Trilha', 'Load Track')}</span>
                        </button>
                      </div>
                    ) : (
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">
                        {tr(
                          'Nenhuma trilha GPS salva ainda (grave na aba Campo).',
                          'No saved GPS tracks yet (record in Field tab).',
                        )}
                      </p>
                    )}
                  </div>
                </div>
              </aside>
            </>
          }
        />
      </ModuleErrorBoundary>

      {/* Resultados 4D Isolados Abaixo do Mapa */}
      {forecastResult && summaryStats && overallStyle && (
        <div data-testid="route-4d-results" className="space-y-4">
          {/* Card de Status Geral & KPIs da Rota */}
          <div
            className={`rounded-2xl border ${overallStyle.cardBorder} ${overallStyle.cardBg} p-4 sm:p-5 shadow-sm space-y-4`}
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    data-testid="route-overall-status-badge"
                    className={`px-3 py-1 rounded-full text-xs font-extrabold border inline-flex items-center gap-1.5 ${overallStyle.pill}`}
                  >
                    <span className={`w-2.5 h-2.5 rounded-full ${overallStyle.dot}`} />
                    {formatRouteStatusLabel(forecastResult.overallStatus, isEn)}
                  </span>
                  <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white">
                    {forecastResult.routeName}
                  </h3>
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-200">
                  {tr('Partida', 'Departure')}:{' '}
                  <strong>
                    {formatExactEtaDateTime(
                      forecastResult.departureUnix,
                      forecastResult.checkpoints[0]?.timezone,
                      locale,
                    )}
                  </strong>{' '}
                  → {tr('Chegada', 'Arrival')}:{' '}
                  <strong>
                    {formatExactEtaDateTime(
                      forecastResult.arrivalUnix,
                      forecastResult.checkpoints[forecastResult.checkpoints.length - 1]?.timezone,
                      locale,
                    )}
                  </strong>{' '}
                  •{' '}
                  <strong>
                    {formatRouteDistance(
                      forecastResult.totalDistanceKm,
                      forecastResult.category,
                      units.wind,
                    )}
                  </strong>{' '}
                  ({formatDurationCompact(forecastResult.estimatedDurationHours, isEn)})
                </p>
              </div>

              {summaryStats.worstCheckpoint && (
                <button
                  type="button"
                  onClick={() => setSelectedCheckpointIndex(forecastResult.worstCheckpointIndex)}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-white/90 dark:bg-slate-900/80 border border-slate-200 dark:border-sky-800 text-left text-xs hover:bg-white transition-colors"
                >
                  <div className="font-bold text-slate-800 dark:text-white">
                    {tr('Trecho Crítico:', 'Critical Leg:')}{' '}
                    <span className="text-[#0080cd] dark:text-sky-300">
                      P{forecastResult.worstCheckpointIndex + 1} @{' '}
                      {formatExactEtaHHMM(
                        summaryStats.worstCheckpoint.etaUnix,
                        summaryStats.worstCheckpoint.timezone,
                      )}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate max-w-[280px]">
                    {summaryStats.worstCheckpoint.reasons[0]}
                  </div>
                </button>
              )}
            </div>

            {/* Grade de KPIs específicos por categoria */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <div className="rounded-xl bg-white/90 dark:bg-[#132a47] border border-slate-200/80 dark:border-sky-800/70 p-2.5">
                <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                  <Wind className="w-3.5 h-3.5 text-[#0080cd]" />
                  {forecastResult.category === 'aerial'
                    ? `${tr('Vento Máx.', 'Max Wind')} ${forecastResult.operationalAltitudeM}m`
                    : tr('Vento Máx. 10m', 'Max 10m Wind')}
                </div>
                <div className="text-sm font-extrabold text-slate-900 dark:text-white mt-0.5">
                  {formatWindValue(summaryStats.maxWindKmh, 1)}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                  {tr('Rajada máx.:', 'Max gust:')} {formatWindValue(summaryStats.maxGustKmh, 1)}
                </div>
              </div>

              <div className="rounded-xl bg-white/90 dark:bg-[#132a47] border border-slate-200/80 dark:border-sky-800/70 p-2.5">
                <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                  <Compass className="w-3.5 h-3.5 text-[#0080cd]" />
                  {tr('Vento Relativo', 'Relative Wind')}
                </div>
                <div className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white mt-0.5">
                  {summaryStats.dominantRelWind}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                  {tr('Ângulo à proa/rumo', 'Relative to course')}
                </div>
              </div>

              <div className="rounded-xl bg-white/90 dark:bg-[#132a47] border border-slate-200/80 dark:border-sky-800/70 p-2.5">
                <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                  <Eye className="w-3.5 h-3.5 text-[#0080cd]" />
                  {tr('Chuva / Visib. Mín.', 'Rain / Min Vis.')}
                </div>
                <div className="text-sm font-extrabold text-slate-900 dark:text-white mt-0.5">
                  {summaryStats.maxRainProb !== null ? `${Math.round(summaryStats.maxRainProb)}%` : '—'}{' '}
                  · {summaryStats.minVisKm !== null ? `${summaryStats.minVisKm.toFixed(1)} km` : '—'}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                  {tr('Pico prob. / menor visib.', 'Peak prob. / min vis.')}
                </div>
              </div>

              {forecastResult.category === 'navigation' ? (
                <>
                  <div className="rounded-xl bg-white/90 dark:bg-[#132a47] border border-slate-200/80 dark:border-sky-800/70 p-2.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                      <Waves className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
                      {tr('Onda Máx. Hs', 'Max Wave Hs')}
                    </div>
                    <div className="text-sm font-extrabold text-slate-900 dark:text-white mt-0.5">
                      {forecastResult.marineCoveredCount > 0
                        ? formatWaveValue(summaryStats.maxWaveM, 2)
                        : tr('Continental', 'Inland')}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      {tr(
                        `Grade marinha: ${forecastResult.marineCoveredCount}/${forecastResult.checkpoints.length}`,
                        `Marine grid: ${forecastResult.marineCoveredCount}/${forecastResult.checkpoints.length}`,
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl bg-white/90 dark:bg-[#132a47] border border-slate-200/80 dark:border-sky-800/70 p-2.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                      <Navigation className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                      {tr('Maré Est. MSL', 'Est. Tide MSL')}
                    </div>
                    <div className="text-sm font-extrabold text-slate-900 dark:text-white mt-0.5">
                      {summaryStats.minTideMslM !== null && summaryStats.maxTideMslM !== null
                        ? `${formatWaveValue(summaryStats.minTideMslM, 2)} → ${formatWaveValue(summaryStats.maxTideMslM, 2)}`
                        : '—'}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      {tr('Grade ~8 km (ref. MSL)', '~8 km grid (MSL ref.)')}
                    </div>
                  </div>

                  <div className="rounded-xl bg-white/90 dark:bg-[#132a47] border border-slate-200/80 dark:border-sky-800/70 p-2.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {tr('Velocidade / Pontos', 'Speed / Points')}
                    </div>
                    <div className="text-sm font-extrabold text-slate-900 dark:text-white mt-0.5">
                      {formatWindValue(forecastResult.avgSpeedKmh, 1)}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      {forecastResult.checkpoints.length} {tr('checkpoints 4D', '4D checkpoints')}
                    </div>
                  </div>
                </>
              ) : forecastResult.category === 'road' ? (
                <>
                  <div className="rounded-xl bg-white/90 dark:bg-[#132a47] border border-slate-200/80 dark:border-sky-800/70 p-2.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {tr('Modo / Velocidade', 'Mode / Speed')}
                    </div>
                    <div className="text-sm font-extrabold text-slate-900 dark:text-white mt-0.5">
                      {formatWindValue(forecastResult.avgSpeedKmh, 0)}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      {tr('Carro / Estrada (A → B)', 'Car / Road (A → B)')}
                    </div>
                  </div>

                  <div className="rounded-xl bg-white/90 dark:bg-[#132a47] border border-slate-200/80 dark:border-sky-800/70 p-2.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                      <Cloud className="w-3.5 h-3.5 text-sky-500" />
                      {tr('CAPE Máx. Rota', 'Max Route CAPE')}
                    </div>
                    <div className="text-sm font-extrabold text-slate-900 dark:text-white mt-0.5">
                      {summaryStats.maxCape !== null ? `${Math.round(summaryStats.maxCape)} J/kg` : '—'}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      {tr('Risco convectivo / trovoada', 'Convective / storm risk')}
                    </div>
                  </div>

                  <div className="rounded-xl bg-white/90 dark:bg-[#132a47] border border-slate-200/80 dark:border-sky-800/70 p-2.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {tr('Checkpoints 4D', '4D Checkpoints')}
                    </div>
                    <div className="text-sm font-extrabold text-slate-900 dark:text-white mt-0.5">
                      {forecastResult.checkpoints.length} {tr('pontos', 'points')}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      {tr('Altitude estrita via DEM', 'Elevation strictly via DEM')}
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="rounded-xl bg-white/90 dark:bg-[#132a47] border border-slate-200/80 dark:border-sky-800/70 p-2.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {tr('Wind Shear Máx.', 'Max Wind Shear')}
                    </div>
                    <div className="text-sm font-extrabold text-slate-900 dark:text-white mt-0.5">
                      {summaryStats.maxShear !== null
                        ? `${summaryStats.maxShear.toFixed(1)} kt/100ft`
                        : '—'}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      {tr('Cisalhamento vertical', 'Vertical shear')}
                    </div>
                  </div>

                  <div className="rounded-xl bg-white/90 dark:bg-[#132a47] border border-slate-200/80 dark:border-sky-800/70 p-2.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                      <Cloud className="w-3.5 h-3.5 text-sky-500" />
                      {tr('Nuvem Baixa / CAPE', 'Low Cloud / CAPE')}
                    </div>
                    <div className="text-sm font-extrabold text-slate-900 dark:text-white mt-0.5">
                      {summaryStats.maxLowCloud !== null ? `${Math.round(summaryStats.maxLowCloud)}%` : '—'}{' '}
                      · {summaryStats.maxCape !== null ? `${Math.round(summaryStats.maxCape)} J/kg` : '—'}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">
                      {tr('Teto baixo / convecção', 'Low ceiling / convection')}
                    </div>
                  </div>

                  <div className="rounded-xl bg-white/90 dark:bg-[#132a47] border border-slate-200/80 dark:border-sky-800/70 p-2.5">
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
                      <Zap className="w-3.5 h-3.5 text-amber-500" />
                      NOAA Kp
                    </div>
                    <div className="text-sm font-extrabold text-slate-900 dark:text-white mt-0.5">
                      Kp {effectiveKp.kp.toFixed(1)} ({effectiveKp.classification.scale})
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      {effectiveKp.classification.label}
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Avisos Operacionais Obrigatórios (DHN / Marinha do Brasil ou DECEA / REDEMET) */}
            <div
              data-testid="route-mandatory-disclaimer"
              className="rounded-xl border border-amber-300/90 dark:border-amber-700/70 bg-amber-50/95 dark:bg-amber-950/40 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-950 dark:text-amber-100"
            >
              <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                {(forecastResult.category === 'navigation' || forecastResult.hasMarineTideData) && (
                  <p>{isEn ? ROUTE_DHN_DISCLAIMER_EN : ROUTE_DHN_DISCLAIMER_PT}</p>
                )}
                {forecastResult.category === 'aerial' && (
                  <p>{isEn ? ROUTE_AERIAL_DISCLAIMER_EN : ROUTE_AERIAL_DISCLAIMER_PT}</p>
                )}
                {forecastResult.category === 'road' && (
                  <p>{isEn ? ROUTE_ROAD_DISCLAIMER_EN : ROUTE_ROAD_DISCLAIMER_PT}</p>
                )}
              </div>
            </div>
          </div>

          {/* Gráfico de Perfil 4D (ECharts dentro de CollapsibleModule + ModuleErrorBoundary) */}
          <RouteProfileChart
            forecastResult={forecastResult}
            isDark={isDark}
            selectedCheckpointIndex={selectedCheckpointIndex}
            onSelectCheckpoint={setSelectedCheckpointIndex}
            onErrorLog={onErrorLog}
          />

          {/* Matriz de Checkpoints P1 → Pn */}
          <CollapsibleModule
            testId="route-checkpoint-matrix-module"
            storageKey="fieldcast_planner_table_open_v43"
            defaultOpen={true}
            keepMounted={true}
            icon={<Table2 className="w-4 h-4 text-[#0080cd] dark:text-sky-400" aria-hidden="true" />}
            title={tr('Matriz 4D de Checkpoints (P1 → Pn)', '4D Checkpoint Matrix (P1 → Pn)')}
            subtitle={tr(
              'Toque em uma linha para destacar o checkpoint correspondente no mapa.',
              'Tap any row to highlight the corresponding checkpoint on the map.',
            )}
          >
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-sky-800/70">
              <table
                data-testid="route-checkpoint-table"
                className="w-full text-left border-collapse text-xs"
              >
                <thead>
                  <tr className="bg-slate-100 dark:bg-[#0f243d] text-slate-700 dark:text-sky-200 border-b border-slate-200 dark:border-sky-800">
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">{tr('Ponto', 'Point')}</th>
                    <th className="py-2.5 px-2.5 font-bold whitespace-nowrap text-right">{tr('Dist.', 'Dist.')}</th>
                    <th className="py-2.5 px-2.5 font-bold whitespace-nowrap">ETA</th>
                    <th className="py-2.5 px-2.5 font-bold whitespace-nowrap text-right">
                      {forecastResult.category === 'aerial'
                        ? `${tr('Vento', 'Wind')} ${forecastResult.operationalAltitudeM}m`
                        : tr('Vento 10m', '10m Wind')}
                    </th>
                    <th className="py-2.5 px-2.5 font-bold whitespace-nowrap text-right">
                      {tr('Rajada', 'Gust')}
                    </th>
                    <th className="py-2.5 px-2.5 font-bold whitespace-nowrap">
                      {tr('Vento Rel.', 'Rel. Wind')}
                    </th>
                    <th className="py-2.5 px-2.5 font-bold whitespace-nowrap text-right">
                      {tr('Chuva', 'Rain')}
                    </th>
                    <th className="py-2.5 px-2.5 font-bold whitespace-nowrap text-right">
                      {tr('Visib.', 'Vis.')}
                    </th>
                    {forecastResult.category === 'navigation' ? (
                      <>
                        <th className="py-2.5 px-2.5 font-bold whitespace-nowrap text-right">
                          {tr('Onda Hs / Tp', 'Wave Hs / Tp')}
                        </th>
                        <th className="py-2.5 px-2.5 font-bold whitespace-nowrap text-right">
                          {tr('Corrente', 'Current')}
                        </th>
                        <th className="py-2.5 px-2.5 font-bold whitespace-nowrap text-right">
                          {tr('Maré MSL', 'Tide MSL')}
                        </th>
                      </>
                    ) : forecastResult.category === 'road' ? (
                      <>
                        <th className="py-2.5 px-2.5 font-bold whitespace-nowrap text-right">
                          {tr('Temp', 'Temp')}
                        </th>
                        <th className="py-2.5 px-2.5 font-bold whitespace-nowrap text-right">CAPE</th>
                        <th className="py-2.5 px-2.5 font-bold whitespace-nowrap text-right">DEM</th>
                      </>
                    ) : (
                      <>
                        <th className="py-2.5 px-2.5 font-bold whitespace-nowrap text-right">Shear</th>
                        <th className="py-2.5 px-2.5 font-bold whitespace-nowrap text-right">
                          {tr('Nuv. B/M/A', 'Cld L/M/H')}
                        </th>
                        <th className="py-2.5 px-2.5 font-bold whitespace-nowrap text-right">CAPE</th>
                        <th className="py-2.5 px-2.5 font-bold whitespace-nowrap text-right">DEM</th>
                      </>
                    )}
                    <th className="py-2.5 px-3 font-bold whitespace-nowrap">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-sky-900/60">
                  {forecastResult.checkpoints.map((cp, idx) => {
                    const statusStyle = getStatusBadgeClasses(cp.status);
                    const relWind = formatRelativeWindSummary(cp.relativeWind, isEn);
                    const isSelected = selectedCheckpointIndex === idx;
                    return (
                      <tr
                        key={`row-cp-${idx}`}
                        onClick={() => setSelectedCheckpointIndex(idx)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-sky-50 dark:bg-sky-900/40'
                            : 'bg-white dark:bg-[#132a47] hover:bg-slate-50 dark:hover:bg-sky-950/40'
                        }`}
                      >
                        <td className="py-2.5 px-3 font-bold text-slate-900 dark:text-white whitespace-nowrap">
                          <div>
                            {cp.checkpoint.label === `P${idx + 1}`
                              ? cp.checkpoint.label
                              : `P${idx + 1} · ${cp.checkpoint.label}`}
                          </div>
                          {cp.checkpoint.bearingDeg !== null && (
                            <div className="text-[10px] font-normal text-slate-500 dark:text-slate-400">
                              {Math.round(cp.checkpoint.bearingDeg)}°{' '}
                              {formatCardinalDirection(cp.checkpoint.bearingDeg)} ·{' '}
                              {formatTempValue(cp.temperature2mC, 1)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                          {formatCompactDistance(
                            cp.checkpoint.cumulativeDistanceKm,
                            forecastResult.category,
                            units.wind,
                          )}
                        </td>
                        <td className="py-2.5 px-2.5 font-mono whitespace-nowrap text-slate-800 dark:text-sky-200 font-semibold">
                          {formatExactEtaDateTime(cp.etaUnix, cp.timezone, locale)}
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-900 dark:text-white font-semibold">
                          {formatWindValue(cp.operationalWindKmh, 1)}{' '}
                          <span className="text-[10px] text-slate-500 dark:text-slate-400 font-sans">
                            {cp.operationalWindDirDeg !== null
                              ? formatCardinalDirection(cp.operationalWindDirDeg)
                              : ''}
                          </span>
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                          {formatWindValue(cp.windGusts10mKmh, 1)}
                        </td>
                        <td className="py-2.5 px-2.5 whitespace-nowrap">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-bold border ${relWind.badgeClass}`}
                          >
                            {relWind.shortLabel}
                          </span>
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                          {formatPrecipValue(cp.precipitationMm, 1)}{' '}
                          <span className="text-[10px] text-slate-500 dark:text-slate-400">
                            (
                            {cp.precipitationProbabilityPct !== null
                              ? `${Math.round(cp.precipitationProbabilityPct)}%`
                              : '—'}
                            )
                          </span>
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                          {cp.visibilityM !== null ? `${(cp.visibilityM / 1000).toFixed(1)} km` : '—'}
                        </td>

                        {forecastResult.category === 'navigation' ? (
                          <>
                            <td className="py-2.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-800 dark:text-slate-100">
                              {cp.marineAvailable
                                ? `${formatWaveValue(cp.waveHeightM, 2)} / ${cp.wavePeriodS !== null ? `${cp.wavePeriodS.toFixed(0)}s` : '—'}`
                                : '—'}
                            </td>
                            <td className="py-2.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                              {cp.marineAvailable ? formatWindValue(cp.oceanCurrentVelocityKmh, 1) : '—'}
                            </td>
                            <td className="py-2.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                              {cp.seaLevelHeightMslM !== null
                                ? formatWaveValue(cp.seaLevelHeightMslM, 2)
                                : '—'}
                            </td>
                          </>
                        ) : forecastResult.category === 'road' ? (
                          <>
                            <td className="py-2.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-800 dark:text-slate-100">
                              {formatTempValue(cp.temperature2mC, 1)}
                            </td>
                            <td className="py-2.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                              {cp.capeJkg !== null ? `${Math.round(cp.capeJkg)}` : '—'}
                            </td>
                            <td className="py-2.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                              {formatAltitudeWithUnit(cp.elevationDemM, units.wave)}
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="py-2.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-800 dark:text-slate-100">
                              {cp.windShearKtPer100ft !== null
                                ? `${cp.windShearKtPer100ft.toFixed(1)}`
                                : '—'}
                            </td>
                            <td className="py-2.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                              {cp.cloudCoverLowPct !== null ? Math.round(cp.cloudCoverLowPct) : '—'}/
                              {cp.cloudCoverMidPct !== null ? Math.round(cp.cloudCoverMidPct) : '—'}/
                              {cp.cloudCoverHighPct !== null ? Math.round(cp.cloudCoverHighPct) : '—'}%
                            </td>
                            <td className="py-2.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                              {cp.capeJkg !== null ? `${Math.round(cp.capeJkg)}` : '—'}
                            </td>
                            <td className="py-2.5 px-2.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-200">
                              {formatAltitudeWithUnit(cp.elevationDemM, units.wave)}
                            </td>
                          </>
                        )}

                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${statusStyle.pill}`}
                            title={cp.reasons.join(' • ')}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${statusStyle.dot}`} />
                            {formatRouteStatusLabel(cp.status, isEn)}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CollapsibleModule>

          {/* Exportar Briefing da Rota (5 Formatos via ShareService) */}
          <CollapsibleModule
            testId="route-export-module"
            storageKey="fieldcast_planner_export_open_v43"
            defaultOpen={true}
            keepMounted={true}
            icon={<FileDown className="w-4 h-4 text-[#0080cd] dark:text-sky-400" aria-hidden="true" />}
            title={tr('Exportar Briefing 4D da Rota', 'Export 4D Route Briefing')}
            subtitle={tr(
              'Geração 100% offline/client-side com avisos obrigatórios em 5 formatos.',
              '100% offline/client-side export with mandatory disclaimers in 5 formats.',
            )}
          >
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="export-route-pdf"
                  onClick={() => handleExportBriefing('pdf')}
                  className="min-h-[44px] min-w-[44px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm transition-colors"
                >
                  <FileDown className="w-4 h-4" aria-hidden="true" />
                  <span>PDF</span>
                </button>

                <button
                  type="button"
                  data-testid="export-route-docx"
                  onClick={() => handleExportBriefing('docx')}
                  className="min-h-[44px] min-w-[44px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 bg-sky-700 hover:bg-sky-600 text-white shadow-sm transition-colors"
                >
                  <FileText className="w-4 h-4" aria-hidden="true" />
                  <span>DOCX</span>
                </button>

                <button
                  type="button"
                  data-testid="export-route-html"
                  onClick={() => handleExportBriefing('html')}
                  className="min-h-[44px] min-w-[44px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 bg-sky-600 hover:bg-sky-500 text-white shadow-sm transition-colors"
                >
                  <FileText className="w-4 h-4" aria-hidden="true" />
                  <span>HTML5</span>
                </button>

                <button
                  type="button"
                  data-testid="export-route-md"
                  onClick={() => handleExportBriefing('md')}
                  className="min-h-[44px] min-w-[44px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border border-slate-300 dark:border-sky-700 bg-slate-50 dark:bg-[#0f243d] hover:bg-sky-50 dark:hover:bg-sky-900/50 text-slate-800 dark:text-sky-100 transition-colors"
                >
                  <BookOpen className="w-4 h-4 text-indigo-500" aria-hidden="true" />
                  <span>Markdown</span>
                </button>

                <button
                  type="button"
                  data-testid="export-route-csv"
                  onClick={() => handleExportBriefing('csv')}
                  className="min-h-[44px] min-w-[44px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border border-slate-300 dark:border-sky-700 bg-slate-50 dark:bg-[#0f243d] hover:bg-sky-50 dark:hover:bg-sky-900/50 text-slate-800 dark:text-sky-100 transition-colors"
                >
                  <FileSpreadsheet className="w-4 h-4 text-emerald-500" aria-hidden="true" />
                  <span>CSV</span>
                </button>
              </div>

              {/* Banner visível com caminho salvo + Compartilhar / Enviar */}
              {lastExport && (
                <div
                  role="status"
                  data-testid="route-export-saved-banner"
                  className="rounded-xl border border-emerald-300 dark:border-emerald-700/70 bg-emerald-50/90 dark:bg-emerald-950/40 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 text-xs text-emerald-950 dark:text-emerald-100 min-w-0">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="font-bold truncate">
                        {tr('Briefing salvo em:', 'Briefing saved to:')}{' '}
                        <span className="font-mono">{lastExport.result.savedPathDisplay}</span>
                      </div>
                      <div className="text-[11px] opacity-85">
                        {lastExport.format.toUpperCase()} •{' '}
                        {(lastExport.result.byteLength / 1024).toFixed(1)} KB
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    data-testid="share-route-briefing-btn"
                    onClick={handleShareLastExport}
                    className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm transition-colors"
                  >
                    <Share2 className="w-4 h-4" aria-hidden="true" />
                    <span>{tr('Compartilhar / Enviar', 'Share / Send')}</span>
                  </button>
                </div>
              )}
            </div>
          </CollapsibleModule>
        </div>
      )}
    </section>
  );
};

export default RoutePlanningTab;
