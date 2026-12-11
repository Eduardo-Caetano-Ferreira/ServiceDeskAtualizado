import { useEffect, useReducer, useRef } from 'react';
import { Plus, X, Zap } from 'lucide-react';
import { createDefaultContact, formatPhone } from './phoneUtils';
import { useFastOs, relatoLimpo, abaAtual } from './fastos';

/**
 * Abas de O.S.: permite começar outra O.S. sem perder a que está em andamento.
 * O formulário ativo continua sendo o `formData` da própria tela (e o rascunho de sempre);
 * as demais abas ficam guardadas em `sd_tabs_<pageId>` no localStorage.
 * O nome da aba é o do cliente: lido pela extensão FastOS (MK) ou, na falta dele, o titular/contato digitado.
 */
const MAX_TABS = 8;
const newId = () => `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

function nomeDaAba(tab, data) {
  const contatos = Array.isArray(data?.contatos) ? data.contatos : [];
  const nomeOk = (c) => c && typeof c.nome === 'string' && c.nome.trim();
  const titular = contatos.find((c) => c.isTitular && nomeOk(c));
  const algum = contatos.find(nomeOk);
  return tab.fastosNome || (titular || algum)?.nome?.trim() || `Nova O.S. ${tab.n}`;
}

export function useOsTabs({ pageId, formData, setFormData, initialState }) {
  const key = `sd_tabs_${pageId}`;
  const [, bump] = useReducer((x) => x + 1, 0);
  const ref = useRef(null);

  if (!ref.current) {
    let loaded = null;
    try {
      const r = JSON.parse(localStorage.getItem(key));
      if (r && Array.isArray(r.tabs) && r.tabs.length && r.tabs.some((t) => t.id === r.active)) loaded = r;
    } catch { /* sem abas salvas */ }
    if (!loaded) {
      const id = newId();
      loaded = { tabs: [{ id, n: 1, fastosNome: '', data: null }], active: id, seq: 1 };
    }
    ref.current = loaded;
  }

  // sempre o cliente que está na extensão NO MOMENTO (a aba selecionada é só quem recebe os dados)
  abaAtual.cliente = '';
  const fastos = useFastOs();

  const persist = () => {
    try { localStorage.setItem(key, JSON.stringify(ref.current)); } catch { /* quota cheia */ }
  };

  const blank = () => {
    const b = { ...initialState, nomeAtendente: localStorage.getItem('serviceDesk_operador') || '' };
    if (Array.isArray(initialState.contatos)) b.contatos = [createDefaultContact('', false, '')];
    return b;
  };

  // mantém a aba ativa igual ao formulário (e guarda o nome do cliente lido pela extensão)
  useEffect(() => {
    const s = ref.current;
    const t = s.tabs.find((x) => x.id === s.active);
    t.data = formData;
    const h = setTimeout(persist, 300);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData]);

  useEffect(() => () => persist(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const activate = (tab, data) => {
    ref.current.active = tab.id;
    persist();
    setFormData(data);
    bump();
  };

  const switchTo = (id) => {
    const s = ref.current;
    if (id === s.active) return;
    const target = s.tabs.find((t) => t.id === id);
    if (target) activate(target, target.data || blank());
  };

  const addTab = () => {
    const s = ref.current;
    if (s.tabs.length >= MAX_TABS) return;
    s.seq += 1;
    const tab = { id: newId(), n: s.seq, fastosNome: '', data: null };
    tab.data = blank();
    s.tabs.push(tab);
    activate(tab, tab.data);
  };

  const closeTab = (id) => {
    const s = ref.current;
    if (s.tabs.length <= 1) return;
    const tab = s.tabs.find((t) => t.id === id);
    if (!tab) return;
    const data = id === s.active ? formData : tab.data;
    if (!window.confirm(`Fechar a aba "${nomeDaAba(tab, data)}"? O que foi preenchido nela será perdido.`)) return;
    const idx = s.tabs.indexOf(tab);
    s.tabs.splice(idx, 1);
    if (id === s.active) {
      const next = s.tabs[Math.min(idx, s.tabs.length - 1)];
      activate(next, next.data || blank());
    } else {
      persist();
      bump();
    }
  };

  // Ao limpar o formulário: a aba perde o nome do cliente
  const resetAba = () => {
    const t = ref.current.tabs.find((x) => x.id === ref.current.active);
    if (t) t.fastosNome = '';
    bump();
  };

  // Puxa tudo o que a extensão leu do atendimento (só os campos que esta tela tem)
  const pullFastOs = () => {
    if (!fastos) return;
    const f = fastos;
    ref.current.tabs.find((t) => t.id === ref.current.active).fastosNome = f.cliente || '';
    setFormData((prev) => {
      const has = (k) => k in initialState;
      const next = { ...prev };
      if (f.maps && has('locMaps')) { next.locMaps = f.maps; next.locMapsNaoEncontrado = false; }
      if (f.roteador && has('roteador')) {
        next.roteador = f.roteador;
        if (f.roteador === 'Smart-Pré' && has('onu')) next.onu = 'Smart-Pré';
      }
      if (f.onu && has('onu')) next.onu = f.onu;
      if (f.clienteDesde && has('clienteDesde')) next.clienteDesde = f.clienteDesde;
      if (f.sinal && has('sinalStatus')) next.sinalStatus = f.sinal;
      if (f.quedas && has('historicoQuedas')) next.historicoQuedas = f.quedas;
      const relato = relatoLimpo(f.relato);
      if (relato && has('solicitacao')) next.solicitacao = relato;
      if (f.telefone && Array.isArray(prev.contatos)) {
        const fone = formatPhone(f.telefone);
        if (!prev.contatos.some((c) => c.numero === fone)) {
          const vazio = prev.contatos[0] && !prev.contatos[0].numero;
          next.contatos = vazio
            ? [{ ...prev.contatos[0], numero: fone }, ...prev.contatos.slice(1)]
            : [...prev.contatos, createDefaultContact(fone, false, '')];
        }
      }
      return next;
    });
    bump();
  };

  const s = ref.current;
  const tabsBar = (
    <div className="flex items-center gap-1.5 overflow-x-auto pb-1" role="tablist" aria-label="Abas de O.S.">
      {s.tabs.length > 1 && s.tabs.map((t) => {
        const active = t.id === s.active;
        const nome = nomeDaAba(t, active ? formData : t.data);
        return (
          <div
            key={t.id}
            className={`shrink-0 inline-flex items-center gap-1 rounded-lg border text-xs font-bold transition ${
              active ? 'bg-primary text-white border-primary' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <button type="button" role="tab" aria-selected={active} onClick={() => switchTo(t.id)} title={nome} className="pl-3 pr-1 py-1.5 max-w-[190px] truncate">
              {nome}
            </button>
            {s.tabs.length > 1 && (
              <button type="button" onClick={() => closeTab(t.id)} title="Fechar aba" aria-label={`Fechar aba ${nome}`} className="pr-2 pl-1 py-1.5 opacity-70 hover:opacity-100">
                <X size={12} />
              </button>
            )}
          </div>
        );
      })}
      {fastos && (
        <button
          type="button"
          onClick={pullFastOs}
          title={`Preencher esta O.S. com tudo que a extensão FastOS leu${fastos.cliente ? ` (${fastos.cliente})` : ''}`}
          className="shrink-0 ml-auto inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 text-xs font-bold hover:bg-amber-100"
        >
          <Zap size={13} /> Puxar do FastOS
        </button>
      )}
      {s.tabs.length < MAX_TABS && (
        <button
          type="button"
          onClick={addTab}
          title="Nova aba: criar outra O.S. sem perder esta"
          className="shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-dashed border-slate-400 text-slate-600 text-xs font-bold hover:bg-slate-50"
        >
          <Plus size={13} /> Nova O.S.
        </button>
      )}
    </div>
  );

  return { tabsBar, resetAba };
}
