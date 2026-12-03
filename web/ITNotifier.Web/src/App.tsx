const apiBaseUrl = import.meta.env.VITE_API_BASE_URL?.trim();

export default function App() {
  return (
    <main className="page">
      <section className="panel" aria-labelledby="page-title">
        <div className="brand-mark" aria-hidden="true">IT</div>
        <p className="eyebrow">INFRASTRUCTURE MONITORING</p>
        <h1 id="page-title">IT-Notifier</h1>
        <p className="intro">Centralização de alertas e acompanhamento da saúde das fontes de monitoramento.</p>
        <div className="status" role="status" aria-live="polite">
          <span className={apiBaseUrl ? 'status-dot configured' : 'status-dot'} />
          <div>
            <strong>{apiBaseUrl ? 'Backend configurado' : 'Frontend publicado'}</strong>
            <p>{apiBaseUrl ? 'O endereço da API foi informado na configuração de build.' : 'A interface PWA está preparada. A conexão com a API será habilitada quando o backend estiver hospedado.'}</p>
          </div>
        </div>
        <p className="footnote">Esta versão inicial valida a estrutura do PWA e a publicação. Ainda não apresenta alertas reais.</p>
      </section>
    </main>
  );
}