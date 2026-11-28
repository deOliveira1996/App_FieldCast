import React, { useEffect, useMemo, useState } from 'react';
import {
  BellPlus,
  BookOpen,
  CheckCircle2,
  Compass,
  Gauge,
  Layers,
  Search,
  ShieldCheck,
  Sun,
  Waves,
  Wind,
  X,
} from 'lucide-react';
import { useLocale, type AppLocale } from '../../context/LocaleContext';
import {
  loadNotificationPreferences,
  NOTIFICATION_RULE_TEMPLATES,
  saveNotificationPreferences,
} from '../../services/notificationService';
import type {
  CustomNotificationRule,
  NotificationRuleTemplate,
  UserNotificationPreferences,
} from '../../types/v4';
import { HELP_TOPICS, HELP_TOPICS_EN, type HelpTopicId } from './HelpPopover';

export interface GlossaryModalProps {
  isOpen: boolean;
  onClose: () => void;
  onActivateTemplate?: (
    template: NotificationRuleTemplate,
    updatedPrefs: UserNotificationPreferences,
  ) => void;
}

interface GlossaryEntry {
  id: string;
  category: 'modelos' | 'confianca' | 'alertas' | 'marinho' | 'campo';
  title: string;
  badge: string;
  summary: string;
  bullets: string[];
  tip?: string;
}

const TOPIC_TO_CATEGORY: Record<HelpTopicId, GlossaryEntry['category']> = {
  ensemble_vs_native: 'modelos',
  vertical_profile: 'modelos',
  model_dispersion: 'modelos',
  confidence: 'confianca',
  confidence_agreement: 'confianca',
  confidence_integrity: 'confianca',
  confidence_proximity: 'confianca',
  confidence_vertical: 'confianca',
  safe_window: 'alertas',
  barometric_trend: 'alertas',
  fog_risk: 'alertas',
  stratified_clouds: 'alertas',
  alerts_builder_help: 'alertas',
  waves_swell: 'marinho',
  ephemeris: 'campo',
  summary_overview: 'campo',
  report_studio_overview: 'campo',
  report_water_balance: 'campo',
  report_gdd: 'campo',
  report_vector_r: 'modelos',
  report_zscore_ols: 'modelos',
  report_era5_hybrid: 'campo',
  report_16d_projection: 'modelos',
  route_planning_4d: 'campo',
  goes_satellite: 'modelos',
  ground_truth_validation: 'confianca',
  bessel_robust_stats: 'modelos',
  tide_alerts_dhn: 'marinho',
  background_alerts_android: 'alertas',
};

const TOPIC_BADGES: Record<HelpTopicId, string> = {
  ensemble_vs_native: 'Multi-Modelo (ECMWF + GFS + ICON + GEM)',
  vertical_profile: '10m a 120m + Lei de Potência α',
  model_dispersion: 'Envelope Mín–Máx & Spread',
  confidence: 'Score 0–100 Auditável',
  confidence_agreement: 'Sub-índice 0–50 pts',
  confidence_integrity: 'Sub-índice 0–30 pts',
  confidence_proximity: 'Sub-índice 0–20 pts',
  confidence_vertical: 'Checagem Lei de Hellmann α',
  safe_window: 'Verde / Amarelo / Vermelho',
  barometric_trend: 'ΔP / 3h > 4 hPa',
  fog_risk: 'Visibilidade < 1km & Spread < 2°C',
  stratified_clouds: 'Baixa / Média / Alta',
  alerts_builder_help: 'Regras & Janelas Horárias',
  waves_swell: 'Open-Meteo Marine Grid',
  ephemeris: 'SunCalc 100% Offline',
  summary_overview: 'Hora Local & 4 Períodos',
  report_studio_overview: 'PDF / DOCX / HTML / MD / CSV',
  report_water_balance: 'FAO-56 (P − ET0)',
  report_gdd: 'GDD Base 10 °C',
  report_vector_r: 'Coerência Vetorial R ∈ [0,1]',
  report_zscore_ols: '|Z| máx & Regressão OLS',
  report_era5_hybrid: 'Reanálise ERA5 + Híbrido',
  report_16d_projection: 'Horizonte Estendido 16 Dias',
  route_planning_4d: 'Rota 4D (GPX/KML/KMZ + ETA)',
  goes_satellite: 'GOES-East IR / Vapor d’Água',
  ground_truth_validation: 'Campo + Calibração Bayesiana',
  bessel_robust_stats: 'Bessel (n−1) • MAD • Theil-Sen',
  tide_alerts_dhn: 'Maré MSL ~8 km (≠ DHN)',
  background_alerts_android: 'Android 2º Plano & Recorrência',
};

const TOPIC_BADGES_EN: Record<HelpTopicId, string> = {
  ensemble_vs_native: 'Multi-Model (ECMWF + GFS + ICON + GEM)',
  vertical_profile: '10m to 120m + Power Law α',
  model_dispersion: 'Min–Max Envelope & Spread',
  confidence: 'Auditable 0–100 Score',
  confidence_agreement: 'Sub-index 0–50 pts',
  confidence_integrity: 'Sub-index 0–30 pts',
  confidence_proximity: 'Sub-index 0–20 pts',
  confidence_vertical: 'Hellmann Power Law α Check',
  safe_window: 'Green / Amber / Red',
  barometric_trend: 'ΔP / 3h > 4 hPa',
  fog_risk: 'Visibility < 1km & Spread < 2°C',
  stratified_clouds: 'Low / Mid / High',
  alerts_builder_help: 'Rules & Time Windows',
  waves_swell: 'Open-Meteo Marine Grid',
  ephemeris: 'SunCalc 100% Offline',
  summary_overview: 'Local Time & 4 Periods',
  report_studio_overview: 'PDF / DOCX / HTML / MD / CSV',
  report_water_balance: 'FAO-56 (P − ET0)',
  report_gdd: 'GDD Base 10 °C',
  report_vector_r: 'Vector Coherence R ∈ [0,1]',
  report_zscore_ols: '|Z| max & OLS Trend',
  report_era5_hybrid: 'ERA5 Reanalysis + Hybrid',
  report_16d_projection: 'Extended 16-Day Horizon',
  route_planning_4d: '4D Route (GPX/KML/KMZ + ETA)',
  goes_satellite: 'GOES-East IR / Water Vapor',
  ground_truth_validation: 'Field Truth + Bayesian Skill',
  bessel_robust_stats: 'Bessel (n−1) • MAD • Theil-Sen',
  tide_alerts_dhn: 'MSL Tide ~8 km (≠ DHN)',
  background_alerts_android: 'Android Background & Recurrence',
};

const FIELD_EXTRA_ENTRIES_PT: GlossaryEntry[] = [
  {
    id: 'manual_usabilidade',
    category: 'campo',
    title: 'Manual Prático de Usabilidade (Guia Completo V4.3)',
    badge: 'Passo a Passo • Full & Minimal',
    summary:
      'Onde encontrar cada ferramenta do FieldCast V4.3 e como operar do Resumo ao Planejador de Rotas 4D, Validação de Campo, Satélite e Alertas Android.',
    bullets: [
      '1. Aba Resumo: GPS automático ao abrir o app; módulo de Efemérides colapsável (alvorada, nascer/pôr do sol, ponto do meio-dia e crepúsculos), status dedicado da Lua com % de iluminação e Caixa de Risco condensada com botão "Mais Detalhes".',
      '2. Onde fica "Validar Tempo": No topo da aba Resumo (barra "Validar Tempo Agora") e no card Condições Atuais. Avalie o tempo real na escala -2 a +2, marque chuva/céu, anexe foto opcional e acumule n >= 10 validações para liberar o modo "Calibrado Local" e exportar/mesclar JSON P2P e limpar o armazenamento.',
      '3. Mapa & Satélite: Abra o painel retrátil no mapa para alternar radar RainViewer, satélite geoestacionário GOES-East em tempo real, grade espacial 3x3 e cache offline isolado abaixo do mapa.',
      '4. Planejador de Rotas 4D: Use o botão "Config & Rotas" sobre o mapa para abrir o painel lateral retrátil. Escolha Carro / Terra (Ponto A → B via Nominatim ou GPS), Marítimo (com aviso DHN) ou Aéreo (10m–1000m), ou importe GPX/KML/KMZ/GeoJSON/CSV e exporte PDF/DOCX/HTML/MD/CSV.',
      '5. Alertas & Segundo Plano: Em Configurações, ative alertas de chuva, vento, maré MSL (~8 km — não substitui tábuas oficiais da DHN / Marinha) e recorrência via Android WorkManager.',
      '6. Edições Full vs Minimal e execução local: O APK Full traz todos os 8 módulos; o APK Minimal (org.fieldcast.app.minimal) foca em previsão leve + resumo rápido e pode ser instalado lado a lado. Para rodar dist/ ou dist-minimal/ no PC, use "npx vite preview --port 4175" ou "--outDir dist-minimal --port 4176".',
    ],
    tip: 'Não abra dist/index.html com duplo clique (file://), pois navegadores bloqueiam módulos ES por CORS; use npx vite preview ou um servidor estático.',
  },
  {
    id: 'field_workflow',
    category: 'campo',
    title: 'Fluxo Rápido de Operação em Campo & Offline',
    badge: 'Celular & Computador (Offline)',
    summary:
      'Como preparar e executar uma missão sem conexão de internet utilizando os recursos integrados do FieldCast.',
    bullets: [
      '1. Salve seus Pontos de Missão: No seletor do topo, busque ou insira coordenadas e favorite seus locais. A última previsão de 168h fica salva no aparelho.',
      '2. Baixe o Mapa da Área de Missão: Na aba "Mapa & Radar", selecione um retângulo de missão para guardar áreas de mapa com suporte offline.',
      '3. Grave Rotas (GPS) e Waypoints: Na aba de Dados & Campo, registre marcações com foto comprimida (~200 KB) e registro automático de vento, pressão e onda do momento.',
      '4. Exporte sem Servidor: Exporte relatórios e trilhas em PDF, DOCX, CSV, JSON, GPX ou GeoJSON diretamente pelo dispositivo.',
    ],
    tip: 'Em ambiente sob sol forte, alterne para o Tema Claro (Alto Contraste Solar) no cabeçalho para leitura imediata.',
  },
  {
    id: 'manual_v43_route_goes',
    category: 'campo',
    title: 'Manual V4.3: Planejamento de Rotas 4D & Satélite GOES-East em Tempo Real',
    badge: 'Rota 4D • GOES-East Tempo Real',
    summary:
      'Guia operacional para avaliar travessias costeiras ou voos em cada checkpoint (espaço + tempo ETA + altitude) e acompanhar nuvens convectivas via GOES-East.',
    bullets: [
      'Importação de Trilhas Offline: Carregue arquivos GPX, KML, KMZ, GeoJSON ou CSV na aba "Rotas 4D" (ou marque pontos no mapa). Trajetos longos são reamostrados automaticamente em até 18 checkpoints preservando partida e chegada.',
      'Perfil Náutico & Aéreo (10m–1000m): Calcula vento relativo ao rumo (proa, través e popa), ondas Hs, corrente marinha, maré estimada MSL (~8 km — NÃO substitui tábuas oficiais DHN/Marinha) e Wind Shear em altitude (NÃO substitui briefings oficiais REDEMET/DECEA).',
      'Satélite Geoestacionário GOES-East em Tempo Real: Na aba "Mapa & Radar", ative a camada GOES-East (Infravermelho / Vapor d’Água) para monitorar frentes frias e topos convectivos mesmo sobre o oceano ou longe de radares Doppler.',
    ],
    tip: 'Compare diferentes horários de partida na aba Rotas 4D e exporte o Briefing 4D (PDF/DOCX/HTML/CSV) antes de perder sinal.',
  },
  {
    id: 'manual_v43_ground_truth_p2p',
    category: 'confianca',
    title: 'Manual V4.3: Validação Local (Ground-Truth), Calibração Bayesiana & Troca JSON',
    badge: 'Ground-Truth • Troca P2P JSON',
    summary:
      'Como registrar condições reais em campo sem instrumentos, mitigar viés do observador e compartilhar datasets offline com sua equipe.',
    bullets: [
      'Referência t0 + Classificador Ordinal Ancorado (-2 a +2): O modal exibe a previsão atual (Temperatura, Vento, Chuva e Céu) como âncora; basta marcar se a temperatura/vento reais estão de "Muito abaixo (-2)" a "Muito acima (+2)", selecionar céu/chuva visual e opcionalmente abrir medições instrumentais ou foto.',
      'Mitigação de Viés do Observador & Cooldown 30 min: Classes visuais objetivas (chuva/céu) e medições instrumentais recebem peso de evidência 1.0; avaliações ordinais relativas recebem peso atenuado 0.5 com ranqueamento direcional entre ECMWF/GFS/ICON/GEM, e um cooldown de 30 min por ponto impede duplicatas.',
      'Aviso de Divergência em Tempo Real (t0): Se um check-in recente (≤ 90 min, ≤ 20 km) contradisser a previsão atual, o Resumo Diário exibe um banner visual apenas para a hora atual, preservando intactas todas as horas futuras.',
      'Calibração Bayesiana Conservadora (n ≥ 10) & Troca P2P (.json): Após 10 registros independentes na região (raio 35 km), desbloqueia o modo opcional "Calibrado Local" com encolhimento n / (n + 10) e limites [10%–50%], além de exportação/mesclagem JSON (fieldcast-gt-v1) sem servidor.',
    ],
    tip: 'O consenso uniforme FieldCast Ensemble permanece como padrão; você pode alternar para "Calibrado Local" e voltar ao padrão com 1 clique.',
  },
  {
    id: 'manual_v43_stats_alerts',
    category: 'alertas',
    title: 'Manual V4.3: Estatística Robusta (Bessel n−1, MAD, Theil-Sen), Marés & Alertas Android',
    badge: 'Bessel (n−1) • Maré DHN • Android',
    summary:
      'Referência rápida sobre o rigor estatístico dos relatórios e matriz comparativa, alertas de maré MSL e vigília em segundo plano no Android.',
    bullets: [
      'Dispersão de Bessel (n−1), MAD Z-Robusto & Theil-Sen: O desvio-padrão amostral (n−1) corrige o viés entre os 4 modelos; MAD (Desvio Absoluto Mediano), Z-Robusto e inclinação Theil-Sen resistem a picos extremos isolados de chuva ou rajada.',
      'Alertas de Maré MSL (~8 km) — Aviso Obrigatório DHN: Configure alertas de maré baixa ou alta em Configurações; pontos continentais ignoram a regra com segurança. A estimativa MSL (~8 km) NÃO substitui tábuas oficiais da DHN / Marinha.',
      'Alertas Android em Segundo Plano & Recorrência: Defina se cada regra dispara 1x por janela, N vezes na janela ou a cada K horas; eventos extremos prioritários podem reforçar o aviso ao menos 2x ao dia com notificações nativas em segundo plano.',
    ],
    tip: 'No Android, libere Notificações, Alarmes Exatos e isenção de otimização de bateria em Configurações para máxima pontualidade.',
  },
  {
    id: 'circular_math',
    category: 'modelos',
    title: 'Média Circular Vetorial (Direção de Vento e Corrente)',
    badge: 'Decomposição u, v & Coerência R',
    summary:
      'Por que o FieldCast nunca faz média aritmética simples entre direções em graus (ex.: 350° e 10°).',
    bullets: [
      'Média aritmética comum entre 350° (Norte) e 10° (Norte) daria 180° (Sul — erro grave de 180°).',
      'O FieldCast decompõe cada vetor nas componentes zonais e meridionais (u = -v·sin θ, v = -v·cos θ) e reconstrói o ângulo verdadeiro via atan2(-u_médio, -v_médio) → 0° (Norte).',
      'O comprimento resultante médio unitário R ∈ [0, 1] mede a coerência direcional pura entre os modelos: R ≈ 1 indica alinhamento total; R ≈ 0 indica direções opostas.',
    ],
    tip: 'Quando R é baixo, o Índice de Confiabilidade reduz os pontos de concordância e alerta sobre incerteza de direção.',
  },
];

const FIELD_EXTRA_ENTRIES_EN: GlossaryEntry[] = [
  {
    id: 'manual_usabilidade',
    category: 'campo',
    title: 'Practical User Manual (Complete V4.3 Guide)',
    badge: 'Step-by-Step • Full & Minimal',
    summary:
      'Where to find every FieldCast V4.3 feature and how to operate Summary, Field Weather Validation, GOES-East Map, 4D Route Planner, Alerts, and Dual APKs.',
    bullets: [
      '1. Summary Tab: GPS-first startup; collapsible Ephemeris card (dawn, sunrise, solar noon, sunset, dusk), dedicated Moon phase + illumination %, and condensed Risk Box with "More Details".',
      '2. Where "Validate Weather" lives: Top quick bar ("Validate Weather Now") of the Summary tab and inside Current Conditions. Rate real conditions on the -2 to +2 anchored scale, pick rain/sky, attach an optional photo, unlock "Locally Calibrated" at n >= 10, and manage storage or JSON export/merge.',
      '3. Map & Satellite: Use the slide-over map drawer to toggle RainViewer radar, real-time GOES-East satellite, 3x3 spatial wind grid, and isolated offline area downloads below the map.',
      '4. 4D Route Planner: Open the slide-over "Config & Routes" panel on the map. Choose Road / Car (Point A → B via Nominatim or GPS), Navigation (Marine with DHN notice), or Aerial (10m–1000m), or import GPX/KML/KMZ/GeoJSON/CSV and export PDF/DOCX/HTML/MD/CSV briefings.',
      '5. Alerts & Background: In Settings, configure weather rules, MSL tide thresholds (~8 km — does NOT replace official DHN / Navy tables), and Android WorkManager recurrence.',
      '6. Full vs Minimal Editions: Full APK includes all 8 tabs; Minimal APK (org.fieldcast.app.minimal) installs side-by-side for lightweight field checks. To run dist/ or dist-minimal/ locally, serve with "npx vite preview --port 4175" or "--outDir dist-minimal --port 4176".',
    ],
    tip: 'Avoid opening dist/index.html directly via file:// since browsers block ES module CORS; always serve via npx vite preview or static HTTP.',
  },
  {
    id: 'field_workflow',
    category: 'campo',
    title: 'Quick Field & Offline Operations Workflow',
    badge: 'Mobile & Desktop (Offline)',
    summary:
      'How to prepare and execute a field mission without internet access using FieldCast built-in offline tools.',
    bullets: [
      '1. Save Mission Locations: Use the top location selector to search or pick coordinates and star favorites. The latest 168h forecast stays saved on your device.',
      '2. Download Offline Map Area: In "Map & Radar", select a mission bounding box to save offline map regions on your device.',
      '3. Record GPS Routes & Waypoints: In Field & Data, log waypoints with compressed photos (~200 KB) and an automatic snapshot of wind, pressure, and waves.',
      '4. Server-Free Exports: Export reports and tracks as PDF, DOCX, CSV, JSON, GPX, or GeoJSON straight from your device.',
    ],
    tip: 'Under bright sunlight, switch to the Light High-Contrast theme in the header for crisp visibility.',
  },
  {
    id: 'manual_v43_route_goes',
    category: 'campo',
    title: 'V4.3 Manual: 4D Route Planning & GOES-East Real-Time Satellite',
    badge: '4D Route • Real-Time GOES-East',
    summary:
      'Operational walkthrough for evaluating coastal crossings or UAV/aerial legs at each checkpoint ETA and tracking convective storms via GOES-East.',
    bullets: [
      'Offline Track Import: Load GPX, KML, KMZ, GeoJSON, or CSV files in the "4D Routes" tab (or drop pins on the map). Long tracks automatically resample up to 18 checkpoints while preserving exact origin and destination.',
      'Marine & Aerial (10m–1000m) Profiles: Evaluates headwind/crosswind/tailwind relative to leg bearing, Hs waves, currents, estimated MSL tide (~8 km — does NOT replace official DHN/Navy tide tables), and altitude Wind Shear (does NOT replace official REDEMET/DECEA briefings).',
      'Real-Time GOES-East Satellite: Enable GOES-East IR / Water Vapor overlays in "Map & Radar" to track cold cloud tops and frontal bands over open oceans and inland regions outside Doppler radar range.',
    ],
    tip: 'Compare departure times in 4D Routes and export the 4D Briefing (PDF/DOCX/HTML/CSV) before heading offline.',
  },
  {
    id: 'manual_v43_ground_truth_p2p',
    category: 'confianca',
    title: 'V4.3 Manual: Local Ground-Truth Validation, Bayesian Calibration & Peer JSON Sharing',
    badge: 'Ground-Truth • Peer JSON Share',
    summary:
      'How to log observed field weather with zero instruments, mitigate observer bias, and merge offline datasets across team devices.',
    bullets: [
      'Pre-populated t0 Anchor + 5-Level Ordinal Classifier (-2 to +2): Displays current forecast Temperature, Wind, Rain, and Sky Cover right at the top; rate real temperature/wind from "Much lower (-2)" to "Much higher (+2)", pick visual sky/rain classes, and optionally expand exact instrument inputs or attach a photo.',
      'Observer-Bias Mitigation & 30-Min Cooldown: Objective visual classes (rain/sky) and exact instrument readings carry full evidence weight (1.0); perceptual ordinal ratings carry attenuated weight (0.5) using directional model ranking across ECMWF/GFS/ICON/GEM, while a 30-min per-location cooldown guards against duplicate spam.',
      'Live Current-Hour Divergence Banner (t0): Recent local check-ins (≤ 90 min, ≤ 20 km) that contradict t0 show an immediate visual notice on the Daily Summary while keeping all future forecast hours untouched.',
      'Conservative Bayesian Calibration (n ≥ 10) & Peer JSON Exchange: Collecting 10+ independent regional records (35 km radius) unlocks the optional "Locally Calibrated" toggle with Bayesian shrinkage n / (n + 10) clamped to [10%–50%], plus Zod-validated offline JSON export/merge (fieldcast-gt-v1).',
    ],
    tip: 'Standard equal-weight FieldCast Ensemble stays the default; switch between "Locally Calibrated" and standard consensus in one tap.',
  },
  {
    id: 'manual_v43_stats_alerts',
    category: 'alertas',
    title: 'V4.3 Manual: Robust Stats (Bessel n−1, MAD, Theil-Sen), Tide Alerts & Android Background',
    badge: 'Bessel (n−1) • DHN Tide • Android',
    summary:
      'Quick reference on V4.3 statistical robustness in comparison matrices/reports, coastal MSL tide alerts, and native Android background scheduling.',
    bullets: [
      'Bessel (n−1), MAD Robust Z-Score & Theil-Sen Slope: Sample standard deviation (n−1) removes small-sample bias across the 4 NWP models; Median Absolute Deviation (MAD), Robust-Z, and Theil-Sen slopes stay stable against isolated rainfall or gust outliers.',
      'Estimated MSL Tide Alerts (~8 km) — Mandatory DHN Notice: Configure low/high tide thresholds in Settings; inland coordinates safely skip tide rules. MSL (~8 km) is guidance only and does NOT replace official DHN / Navy port tide tables.',
      'Android Background Alerts & Recurrence: Configure once-per-window, N-times-per-window, or every-K-hours recurrence; priority extreme events can re-notify at least 2x/day via native Android background workers.',
    ],
    tip: 'On Android, allow Notifications, Exact Alarms, and Battery Optimization exemption in Settings for reliable background alerts.',
  },
  {
    id: 'circular_math',
    category: 'modelos',
    title: 'Vector Circular Mean (Wind & Current Direction)',
    badge: 'u, v Decomposition & Coherence R',
    summary:
      'Why FieldCast never averages angular directions arithmetically (e.g., 350° and 10°).',
    bullets: [
      'A plain arithmetic mean of 350° (North) and 10° (North) yields 180° (South — a severe 180° error).',
      'FieldCast decomposes each vector into zonal/meridional components (u = -v·sin θ, v = -v·cos θ) and reconstructs the true angle via atan2(-u_mean, -v_mean) → 0° (North).',
      'The mean resultant length R ∈ [0, 1] measures pure directional coherence across models: R ≈ 1 means full alignment; R ≈ 0 means opposing directions.',
    ],
    tip: 'When R is low, the Confidence Index lowers model-agreement points and warns about directional uncertainty.',
  },
];

const TEMPLATE_TRANSLATIONS_EN: Record<
  string,
  { name: string; categoryLabel: string; description: string }
> = {
  'tpl-extreme-storm': {
    name: 'Civil Defense — Storm, Lightning & Severe Gusts',
    categoryLabel: 'Civil Defense & Safety',
    description:
      '24h monitoring for severe downpours, lightning risk, and intense gusts without time restrictions.',
  },
  'tpl-morning-field': {
    name: 'Daily Field Planning (Morning Window)',
    categoryLabel: 'Land & Field Operations',
    description:
      'Tracks temperature range (14–32 °C), wind, and rain probability during daytime, notifying from 06:30.',
  },
  'tpl-marine-drone': {
    name: 'Marine & Aviation Alert (Wind, Wave & Kp)',
    categoryLabel: 'Coastal Marine & Drone/UAV',
    description:
      'Monitors sustained wind, significant wave height, and NOAA Kp geomagnetic index starting at 05:30.',
  },
};

function getTemplateConditionChips(tpl: NotificationRuleTemplate, locale: AppLocale): string[] {
  const isEn = locale === 'en';
  const c = tpl.suggestedConditions;
  const chips: string[] = [];
  if (c.minTempC !== undefined && c.minTempC !== null) {
    chips.push(`${isEn ? 'Min Temp' : 'Temp Mín'}: ${c.minTempC} °C`);
  }
  if (c.maxTempC !== undefined && c.maxTempC !== null) {
    chips.push(`${isEn ? 'Max Temp' : 'Temp Máx'}: ${c.maxTempC} °C`);
  }
  if (c.minPrecipProbPct !== undefined && c.minPrecipProbPct !== null) {
    chips.push(`${isEn ? 'Rain' : 'Chuva'} ≥ ${c.minPrecipProbPct}%`);
  }
  if (c.maxWindKmh !== undefined && c.maxWindKmh !== null) {
    chips.push(`${isEn ? 'Wind' : 'Vento'} ≥ ${c.maxWindKmh} km/h`);
  }
  if (c.maxGustKmh !== undefined && c.maxGustKmh !== null) {
    chips.push(`${isEn ? 'Gust' : 'Rajada'} ≥ ${c.maxGustKmh} km/h`);
  }
  if (c.maxWaveM !== undefined && c.maxWaveM !== null) {
    chips.push(`${isEn ? 'Wave' : 'Onda'} ≥ ${c.maxWaveM} m`);
  }
  if (c.maxKpIndex !== undefined && c.maxKpIndex !== null) {
    chips.push(`Kp ≥ ${c.maxKpIndex}`);
  }
  return chips;
}

export const GlossaryModal: React.FC<GlossaryModalProps> = ({
  isOpen,
  onClose,
  onActivateTemplate,
}) => {
  const { locale, tr } = useLocale();
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<'todos' | GlossaryEntry['category']>(
    'todos',
  );
  const [activatedTemplateIds, setActivatedTemplateIds] = useState<string[]>([]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const prefs = loadNotificationPreferences();
    const activeIds = NOTIFICATION_RULE_TEMPLATES.filter((tpl) =>
      prefs.rules.some(
        (r) => r.enabled && (r.id === `rule-${tpl.templateId}` || r.name === tpl.name),
      ),
    ).map((tpl) => tpl.templateId);
    setActivatedTemplateIds(activeIds);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const allEntries = useMemo<GlossaryEntry[]>(() => {
    const extraEntries = locale === 'en' ? FIELD_EXTRA_ENTRIES_EN : FIELD_EXTRA_ENTRIES_PT;
    const topicDict = locale === 'en' ? HELP_TOPICS_EN : HELP_TOPICS;
    const badgeDict = locale === 'en' ? TOPIC_BADGES_EN : TOPIC_BADGES;

    return [
      ...extraEntries,
      ...(Object.keys(HELP_TOPICS) as HelpTopicId[]).map((topicId) => {
        const topicDef = topicDict[topicId];
        return {
          id: topicId,
          category: TOPIC_TO_CATEGORY[topicId],
          title: topicDef.title,
          badge: badgeDict[topicId],
          summary: topicDef.summary,
          bullets: topicDef.details,
          tip: topicDef.operationalTip,
        };
      }),
    ];
  }, [locale]);

  if (!isOpen) {
    return null;
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredEntries = allEntries.filter((entry) => {
    const matchesCategory = activeCategory === 'todos' || entry.category === activeCategory;
    if (!matchesCategory) {
      return false;
    }
    if (!normalizedQuery) {
      return true;
    }
    return (
      entry.title.toLowerCase().includes(normalizedQuery) ||
      entry.summary.toLowerCase().includes(normalizedQuery) ||
      entry.badge.toLowerCase().includes(normalizedQuery) ||
      entry.bullets.some((b) => b.toLowerCase().includes(normalizedQuery))
    );
  });

  const showTemplatesSection = activeCategory === 'todos' || activeCategory === 'alertas';
  const filteredTemplates = showTemplatesSection
    ? NOTIFICATION_RULE_TEMPLATES.filter((tpl) => {
        if (!normalizedQuery) {
          return true;
        }
        const enCopy = TEMPLATE_TRANSLATIONS_EN[tpl.templateId];
        const haystack = [
          tpl.name,
          tpl.categoryLabel,
          tpl.description,
          enCopy?.name ?? '',
          enCopy?.categoryLabel ?? '',
          enCopy?.description ?? '',
        ]
          .join(' ')
          .toLowerCase();
        return haystack.includes(normalizedQuery);
      })
    : [];

  const handleActivateTemplateClick = (tpl: NotificationRuleTemplate) => {
    const current = loadNotificationPreferences();
    const targetRuleId = `rule-${tpl.templateId}`;
    const existingIdx = current.rules.findIndex(
      (r) => r.id === targetRuleId || r.name === tpl.name,
    );

    const newRule: CustomNotificationRule = {
      id: existingIdx >= 0 ? current.rules[existingIdx]!.id : targetRuleId,
      name: tpl.name,
      enabled: true,
      conditions: { ...tpl.suggestedConditions },
      timeWindow: { ...tpl.suggestedTimeWindow },
      customTitle: tpl.suggestedTitle,
      customMessage: tpl.suggestedMessage,
      createdAtIso:
        existingIdx >= 0
          ? current.rules[existingIdx]!.createdAtIso
          : new Date().toISOString(),
      lastTriggeredIso:
        existingIdx >= 0 ? current.rules[existingIdx]!.lastTriggeredIso ?? null : null,
    };

    const nextRules =
      existingIdx >= 0
        ? current.rules.map((r, idx) => (idx === existingIdx ? newRule : r))
        : [...current.rules, newRule];

    const saved = saveNotificationPreferences({
      ...current,
      masterEnabled: true,
      rules: nextRules,
    });

    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(
        new CustomEvent<UserNotificationPreferences>('fieldcast:notification-prefs-updated', {
          detail: saved,
        }),
      );
    }

    setActivatedTemplateIds((prev) =>
      prev.includes(tpl.templateId) ? prev : [...prev, tpl.templateId],
    );

    onActivateTemplate?.(tpl, saved);
  };

  const categories: Array<{
    id: 'todos' | GlossaryEntry['category'];
    label: string;
    Icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'todos', label: tr('Todos', 'All'), Icon: BookOpen },
    { id: 'campo', label: tr('Guia de Campo', 'Field Guide'), Icon: Compass },
    { id: 'modelos', label: tr('Modelos & Perfil Vertical', 'Models & Vertical Profile'), Icon: Wind },
    { id: 'confianca', label: tr('Confiabilidade', 'Confidence'), Icon: ShieldCheck },
    { id: 'alertas', label: tr('Alertas & Semáforo', 'Alerts & Safe Window'), Icon: Gauge },
    { id: 'marinho', label: tr('Ondas & Marinho', 'Waves & Marine'), Icon: Waves },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="glossary-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-sky-950/45 dark:bg-slate-950/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-3xl border border-sky-200 dark:border-sky-800 bg-white dark:bg-[#132a47] text-slate-800 dark:text-sky-50 shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-sky-100 dark:border-sky-800 bg-gradient-to-r from-sky-50 via-blue-50/40 to-white dark:from-[#0f243d] dark:to-[#132a47]">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-[#0080cd] text-white shadow-sm">
              <BookOpen className="w-6 h-6" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="glossary-modal-title"
                className="text-lg md:text-xl font-bold text-slate-900 dark:text-white"
              >
                {tr('Guia Rápido & Glossário', 'Quick Guide & Glossary')}
              </h2>
              <p className="text-xs text-slate-600 dark:text-sky-200/80">
                {tr(
                  'Explicações simples e diretas sobre vento, ondas, modelos, alertas e operação em campo',
                  'Clear, practical explanations about wind, waves, models, alerts, and field operations',
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={tr(
              'Fechar Guia Rápido e Glossário',
              'Close Quick Guide & Glossary',
            )}
            className="min-h-[44px] min-w-[44px] rounded-xl inline-flex items-center justify-center text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors focus:outline-none focus:ring-2 focus:ring-sky-500"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Search & Category Filter */}
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3 bg-white dark:bg-slate-900">
          <div className="relative">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={tr(
                'Buscar termo ou manual (ex.: Rota 4D, GOES, Maré DHN, Bessel, Ground-Truth, Android)...',
                'Search term or manual (e.g., 4D Route, GOES, DHN Tide, Bessel, Ground-Truth, Android)...',
              )}
              aria-label={tr('Filtrar termos do glossário', 'Filter glossary terms')}
              className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>

          <div className="flex items-center gap-2 overflow-x-auto scrollbar-thin pb-1">
            {categories.map(({ id, label, Icon }) => {
              const isActive = activeCategory === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveCategory(id)}
                  className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 shrink-0 transition-colors focus:outline-none focus:ring-2 focus:ring-sky-500 ${
                    isActive
                      ? 'bg-sky-600 text-white shadow-sm'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                >
                  <Icon className="w-4 h-4" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Content List */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-5 scrollbar-thin flex-1">
          {/* 3 Guide Templates inside Help Center */}
          {filteredTemplates.length > 0 && (
            <section
              data-testid="glossary-guide-templates"
              className="rounded-2xl border border-sky-200 dark:border-sky-800 bg-sky-50/60 dark:bg-sky-950/35 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BellPlus className="w-4 h-4 text-[#0080cd] dark:text-sky-400" aria-hidden="true" />
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    {tr(
                      'Modelos Prontos de Alerta (Ativação em 1 Clique)',
                      'Ready-to-Use Alert Templates (1-Click Activation)',
                    )}
                  </h3>
                </div>
                <span className="text-[11px] font-semibold text-sky-700 dark:text-sky-300">
                  {tr(
                    'Desativados por padrão — ative os que desejar monitorar',
                    'Off by default — activate the ones you want to monitor',
                  )}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {filteredTemplates.map((tpl) => {
                  const enCopy = TEMPLATE_TRANSLATIONS_EN[tpl.templateId];
                  const titleText = locale === 'en' && enCopy ? enCopy.name : tpl.name;
                  const categoryText =
                    locale === 'en' && enCopy ? enCopy.categoryLabel : tpl.categoryLabel;
                  const descText =
                    locale === 'en' && enCopy ? enCopy.description : tpl.description;
                  const chips = getTemplateConditionChips(tpl, locale);
                  const isActivated = activatedTemplateIds.includes(tpl.templateId);

                  return (
                    <article
                      key={tpl.templateId}
                      className="flex flex-col justify-between rounded-xl border border-sky-200/80 dark:border-sky-800/80 bg-white dark:bg-slate-900/90 p-3.5 shadow-xs"
                    >
                      <div className="space-y-2">
                        <span className="inline-block rounded-md bg-indigo-100 dark:bg-indigo-950/80 px-2 py-0.5 text-[11px] font-semibold text-indigo-800 dark:text-indigo-300">
                          {categoryText}
                        </span>
                        <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white leading-snug">
                          {titleText}
                        </h4>
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                          {descText}
                        </p>

                        <div className="flex flex-wrap gap-1 pt-1">
                          <span className="rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:text-slate-200">
                            {tr('Janela', 'Window')} {tpl.suggestedTimeWindow.startHHMM}–
                            {tpl.suggestedTimeWindow.endHHMM}
                          </span>
                          {chips.map((chip) => (
                            <span
                              key={chip}
                              className="rounded-md bg-sky-100/80 dark:bg-sky-900/50 px-2 py-0.5 text-[10px] font-semibold text-sky-900 dark:text-sky-200"
                            >
                              {chip}
                            </span>
                          ))}
                        </div>
                      </div>

                      <button
                        type="button"
                        data-testid={`use-template-${tpl.templateId}`}
                        onClick={() => handleActivateTemplateClick(tpl)}
                        className={`mt-3 min-h-[44px] w-full px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors focus:outline-none focus:ring-2 focus:ring-sky-500 ${
                          isActivated
                            ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                            : 'bg-[#0080cd] hover:bg-[#006eb3] text-white'
                        }`}
                      >
                        {isActivated ? (
                          <>
                            <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>
                              {tr('Alerta Ativo — Atualizar', 'Alert Active — Update')}
                            </span>
                          </>
                        ) : (
                          <>
                            <BellPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
                            <span>{tr('Ativar como Alerta', 'Activate as Alert')}</span>
                          </>
                        )}
                      </button>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {filteredEntries.length === 0 && filteredTemplates.length === 0 ? (
            <div className="text-center py-12 space-y-2">
              <Layers className="w-10 h-10 text-slate-400 mx-auto" aria-hidden="true" />
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-300">
                {tr(
                  `Nenhum tópico encontrado para "${searchQuery}".`,
                  `No topics found for "${searchQuery}".`,
                )}
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setActiveCategory('todos');
                }}
                className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold bg-sky-600 text-white hover:bg-sky-500 transition-colors"
              >
                {tr('Limpar Filtro', 'Clear Filter')}
              </button>
            </div>
          ) : (
            filteredEntries.map((entry) => (
              <article
                key={entry.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 sm:p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {entry.title}
                  </h3>
                  <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-sky-500/15 text-sky-800 dark:text-sky-300 border border-sky-500/30">
                    {entry.badge}
                  </span>
                </div>

                <p className="text-xs sm:text-sm font-medium text-slate-700 dark:text-slate-300 leading-relaxed">
                  {entry.summary}
                </p>

                <ul className="space-y-1.5 text-xs sm:text-sm text-slate-600 dark:text-slate-300 list-disc pl-5 leading-relaxed">
                  {entry.bullets.map((bullet, idx) => (
                    <li key={idx}>{bullet}</li>
                  ))}
                </ul>

                {entry.tip && (
                  <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-950 dark:text-amber-200">
                    <Sun
                      className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>
                      <strong>{tr('Recomendação Prática:', 'Practical Tip:')}</strong> {entry.tip}
                    </span>
                  </div>
                )}
              </article>
            ))
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {tr(
              'FieldCast — Resolução horária 168h (7 dias) • Altitude do terreno Open-Meteo',
              'FieldCast — 168h (7-day) hourly resolution • Open-Meteo terrain elevation',
            )}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] px-5 py-2 rounded-xl text-sm font-bold bg-slate-900 dark:bg-sky-600 text-white hover:opacity-95 transition-opacity focus:outline-none focus:ring-2 focus:ring-sky-500"
          >
            {tr('Entendi', 'Got it')}
          </button>
        </div>
      </div>
    </div>
  );
};
