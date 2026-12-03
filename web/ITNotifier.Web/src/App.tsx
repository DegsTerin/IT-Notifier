const navigation = [
  { label: 'Visão geral', active: true },
  { label: 'Alertas', active: false },
  { label: 'Fontes', active: false },
  { label: 'Histórico', active: false },
  { label: 'Configurações', active: false }
];

function MetricCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <article className="metric-card">
      <span className="metric-label">{label}</span>
      <strong className="metric-value">{value}</strong>
      <span className="metric-detail">{detail}</span>
    </article>
  );
}

export default function App() {
  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Navegação principal">
        <a className="brand" href="#overview" aria-label="IT-Notifier, visão geral">
          <span className="brand-mark">IT</span>
          <span>IT-Notifier</span>
        </a>
        <span className="nav-caption">MONITORAMENTO</span>
        <nav className="navigation">
          {navigation.map((item) => (
            <a
              key={item.label}
              href={item.active ? '#overview' : '#'}
              className={item.active ? 'nav-link active' : 'nav-link'}
              aria-current={item.active ? 'page' : undefined}
              onClick={item.active ? undefined : (event) => event.preventDefault()}
            >
              <span className="nav-indicator" aria-hidden="true" />
              {item.label}
            </a>
          ))}
        </nav>
        <div className="sidebar-footer">
          <span className="connection-dot" />
          <span>Interface inicial</span>
        </div>
      </aside>

      <main className="main-content" id="overview">
        <header className="topbar">
          <div>
            <p className="breadcrumb">IT-NOTIFIER <span>/</span> VISÃO GERAL</p>
            <h1>Visão geral</h1>
          </div>
          <span className="environment-tag">AMBIENTE WEB</span>
        </header>

        <section className="welcome">
          <div>
            <p className="section-kicker">CENTRAL DE MONITORAMENTO</p>
            <h2>Olá! Aqui está o estado do seu ambiente.</h2>
            <p>Os indicadores serão atualizados quando a API estiver conectada.</p>
          </div>
          <div className="welcome-symbol" aria-hidden="true">⌁</div>
        </section>

        <section className="metrics" aria-label="Indicadores de monitoramento">
          <MetricCard label="Alertas ativos" value="—" detail="Aguardando conexão com a API" />
          <MetricCard label="Fontes monitoradas" value="—" detail="Aguardando conexão com a API" />
          <MetricCard label="Alertas críticos" value="—" detail="Aguardando conexão com a API" />
          <MetricCard label="Última atualização" value="—" detail="Ainda não disponível" />
        </section>

        <section className="content-card" aria-labelledby="alerts-title">
          <div className="card-heading">
            <div>
              <p className="section-kicker">ACOMPANHAMENTO</p>
              <h2 id="alerts-title">Alertas recentes</h2>
            </div>
            <span className="muted-tag">Sem conexão</span>
          </div>
          <div className="empty-state">
            <div className="empty-icon" aria-hidden="true">⌕</div>
            <h3>Nenhum dado disponível ainda</h3>
            <p>Quando o backend estiver hospedado e conectado, os alertas recentes aparecerão aqui.</p>
          </div>
        </section>

        <footer className="page-footer">
          <span>IT-Notifier · Interface em desenvolvimento</span>
          <span>Os dados reais dependem da conexão com o backend.</span>
        </footer>
      </main>
    </div>
  );
}