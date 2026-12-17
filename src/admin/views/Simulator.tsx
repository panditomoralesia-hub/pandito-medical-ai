import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, FlaskConical, Play, Search, ShieldCheck, XCircle } from 'lucide-react';
import { Alert, Badge, Button, Input } from '../../components';
import { PageHeader } from '../ui';
import {
  runSimulator, summarizeSimulator, type SimulatorResult,
} from '../../../shared/conversational-engine';

type StatusFilter = 'all' | 'passed' | 'failed';

export default function Simulator() {
  const [runId, setRunId] = useState(1);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // El motor es puro y local: esta vista no llama red, D1, DeepSeek,
  // Zernio ni Messenger. runId solo permite repetir la batería tras un
  // despliegue/recarga y comprobar que el resultado es determinista.
  const results = useMemo(() => {
    void runId;
    return runSimulator();
  }, [runId]);
  const summary = useMemo(() => summarizeSimulator(results), [results]);
  const categories = useMemo(
    () => [...new Set(results.map((r) => r.testCase.category))],
    [results],
  );
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return results.filter((r) => {
      if (category !== 'all' && r.testCase.category !== category) return false;
      if (status === 'passed' && !r.passed) return false;
      if (status === 'failed' && r.passed) return false;
      if (!q) return true;
      return [r.testCase.id, r.testCase.category, r.testCase.title, r.testCase.input,
        r.decision.intent, r.decision.action, r.decision.reply]
        .join(' ').toLowerCase().includes(q);
    });
  }, [results, query, category, status]);
  const selected: SimulatorResult | undefined =
    results.find((r) => r.testCase.id === selectedId) ?? visible[0];

  return (
    <div>
      <PageHeader
        title="Simulador Inés"
        desc="100 casos sintéticos contra el motor conversacional compartido. Sirve para ver fallas antes de que lleguen a Messenger."
        actions={(
          <Button onClick={() => setRunId((n) => n + 1)}>
            <Play className="size-4" aria-hidden /> Correr 100 casos
          </Button>
        )}
      />

      <div className="mb-5">
        <Alert tone="info">
          <span className="inline-flex items-center gap-2 font-semibold">
            <ShieldCheck className="size-4" aria-hidden /> Cero envío real.
          </span>{' '}
          Todo corre en este navegador con datos ficticios: no se manda ningún
          mensaje, no se crea ninguna cita y no se consulta DeepSeek.
        </Alert>
      </div>

      <section aria-label="Resumen del simulador" className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Casos" value={summary.total} detail="10 categorías × 10" />
        <Metric label="Aprobados" value={summary.passed} detail={`${summary.passRate}% de la batería`} good />
        <Metric label="Fallas" value={summary.failed} detail={summary.failed ? 'Revisar detalle abajo' : 'Sin fallas en esta corrida'} bad={summary.failed > 0} />
        <Metric label="Corrida" value={`#${runId}`} detail="Determinista y reproducible" />
      </section>

      <section aria-label="Resultado por categoría" className="a-surface mb-5 rounded-3xl p-5">
        <h2 className="flex items-center gap-2 font-serif text-xl">
          <FlaskConical className="a-accent size-5" aria-hidden /> Por categoría
        </h2>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          {summary.categories.map((row) => (
            <button key={row.category} type="button"
              onClick={() => setCategory(row.category)}
              className="a-surface2 min-h-11 rounded-2xl p-3 text-left transition hover:opacity-85"
              aria-pressed={category === row.category}>
              <span className="block text-sm font-bold">{row.category}</span>
              <span className="a-muted mt-1 block text-sm">{row.passed}/{row.total} aprobados</span>
              <span className="mt-2 block h-2 overflow-hidden rounded-full bg-black/10 dark:bg-white/15" aria-hidden>
                <span className="block h-full rounded-full" style={{
                  width: `${row.total ? (row.passed / row.total) * 100 : 0}%`,
                  background: row.failed ? '#b91c1c' : '#2e7d5b',
                }} />
              </span>
            </button>
          ))}
        </div>
      </section>

      <section aria-label="Casos del simulador" className="a-surface rounded-3xl p-5">
        <div className="grid gap-3 lg:grid-cols-[1fr_220px_180px]">
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">Buscar caso</span>
            <span className="relative block">
              <Search className="a-muted pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2" aria-hidden />
              <Input value={query} onChange={(e) => setQuery(e.target.value)}
                placeholder="precio, correo, emergencia, cancel…" className="pl-10" />
            </span>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">Categoría</span>
            <select value={category} onChange={(e) => setCategory(e.target.value)}
              className="a-surface min-h-12 w-full rounded-2xl px-3 text-base">
              <option value="all">Todas</option>
              {categories.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">Resultado</span>
            <select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}
              className="a-surface min-h-12 w-full rounded-2xl px-3 text-base">
              <option value="all">Todos</option>
              <option value="passed">Aprobados</option>
              <option value="failed">Fallas</option>
            </select>
          </label>
        </div>

        <p className="a-muted mt-4 text-sm" role="status">
          Mostrando {visible.length} de {summary.total} casos.
        </p>

        <div className="mt-4 grid gap-5 xl:grid-cols-[minmax(0,1.15fr)_minmax(320px,.85fr)]">
          <div className="max-h-[720px] space-y-2 overflow-y-auto pr-1" aria-label="Lista de casos">
            {visible.map((result) => (
              <button key={result.testCase.id} type="button"
                onClick={() => setSelectedId(result.testCase.id)}
                aria-current={selected?.testCase.id === result.testCase.id || undefined}
                className="a-surface2 flex min-h-11 w-full items-start gap-3 rounded-2xl p-3 text-left transition hover:opacity-90">
                {result.passed
                  ? <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden />
                  : <XCircle className="mt-0.5 size-5 shrink-0 text-red-700 dark:text-red-300" aria-hidden />}
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <strong className="text-sm">{result.testCase.title}</strong>
                    <Badge tone={result.passed ? 'green' : 'red'}>{result.passed ? 'Pasa' : 'Falla'}</Badge>
                    <span className="a-muted text-xs">{result.testCase.category} · {result.testCase.id}</span>
                  </span>
                  <span className="a-muted mt-1 block break-words text-sm">“{result.testCase.input}”</span>
                  <span className="mt-1 block text-xs font-semibold">
                    {result.decision.intent} → {result.decision.action}
                  </span>
                </span>
              </button>
            ))}
            {!visible.length && (
              <div className="a-surface2 rounded-2xl p-5 text-center">
                <AlertTriangle className="a-accent mx-auto size-6" aria-hidden />
                <p className="mt-2 font-semibold">Ningún caso coincide con esos filtros.</p>
                <p className="a-muted mt-1 text-sm">Cambia la búsqueda, categoría o resultado.</p>
              </div>
            )}
          </div>

          <aside aria-label="Detalle del caso" className="a-surface2 h-fit rounded-3xl p-5 xl:sticky xl:top-5">
            {selected ? <CaseDetail result={selected} /> : (
              <p className="a-muted text-sm">Selecciona un caso para ver la decisión completa.</p>
            )}
          </aside>
        </div>
      </section>
    </div>
  );
}

function Metric({ label, value, detail, good, bad }: {
  label: string; value: string | number; detail: string; good?: boolean; bad?: boolean;
}) {
  return (
    <div className="a-surface rounded-3xl p-5">
      <p className="a-muted text-sm font-semibold">{label}</p>
      <p className="mt-1 font-serif text-4xl" style={good ? { color: '#2e7d5b' } : bad ? { color: '#b91c1c' } : undefined}>
        {value}
      </p>
      <p className="a-muted mt-1 text-sm">{detail}</p>
    </div>
  );
}

function CaseDetail({ result }: { result: SimulatorResult }) {
  const { testCase, decision } = result;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-serif text-2xl">{testCase.title}</h2>
        <Badge tone={result.passed ? 'green' : 'red'}>{result.passed ? 'Pasa' : 'Falla'}</Badge>
      </div>
      <p className="a-muted mt-1 text-sm">{testCase.category} · {testCase.id}</p>

      <h3 className="mt-5 text-sm font-bold uppercase tracking-wide">Paciente sintética</h3>
      <p className="a-surface mt-2 rounded-2xl p-3">“{testCase.input}”</p>

      <h3 className="mt-5 text-sm font-bold uppercase tracking-wide">Respuesta del motor</h3>
      <p className="a-surface mt-2 whitespace-pre-wrap rounded-2xl p-3">
        {decision.reply || '(silencio intencional: humano externo manda)'}
      </p>

      <dl className="mt-5 grid grid-cols-2 gap-3 text-sm">
        <Detail label="Intención" value={decision.intent} />
        <Detail label="Etapa" value={decision.stage} />
        <Detail label="Acción" value={decision.action} />
        <Detail label="Esperado" value={`${testCase.expectedIntent} → ${testCase.expectedAction}`} />
        <Detail label="Humano" value={decision.requiresHuman ? 'Sí' : 'No'} />
        <Detail label="Modelo" value={decision.requiresModel ? 'Permitido acotado' : 'No necesario'} />
        <Detail label="Puede agendar" value={decision.canBook ? 'Sí, servidor valida' : 'No'} />
        <Detail label="Faltantes" value={decision.missing.join(', ') || 'Ninguno'} />
      </dl>

      <h3 className="mt-5 text-sm font-bold uppercase tracking-wide">Razones</h3>
      <div className="mt-2 flex flex-wrap gap-2">
        {decision.reasonCodes.map((code) => <Badge key={code} tone="gray">{code}</Badge>)}
      </div>

      {result.failures.length > 0 && (
        <div className="mt-5">
          <Alert tone="error">
            <strong>Fallas:</strong> {result.failures.join(' · ')}
          </Alert>
        </div>
      )}
      {decision.invariantViolations.length === 0 && (
        <p className="a-muted mt-5 flex items-center gap-2 text-sm">
          <ShieldCheck className="size-4 shrink-0" aria-hidden />
          Invariantes de salida sin violaciones.
        </p>
      )}
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="a-surface rounded-2xl p-3">
      <dt className="a-muted text-xs font-semibold">{label}</dt>
      <dd className="mt-1 break-words font-semibold">{value}</dd>
    </div>
  );
}
