// Biblioteca pública Escuta do Cotidiano.
// Sem conteúdo do livro no pacote: o acesso é validado na Edge Function
// escuta-validate-access e capítulos/imagens descem por URLs assinadas (600s),
// ficando em cache neste aparelho para leitura offline.
const app = document.getElementById('app');
const API = 'https://obwkbvdvizjuijaxsjlo.supabase.co/functions/v1';
const LINK_PUBLICO = 'https://giltonvasconcelos.github.io/amorepsicanalise/esgotamento/';
const CACHE_CONTEUDO = 'escuta-conteudo-v1';
const $ = s => document.querySelector(s);
let volumes = [], artigos = [], livro = null, capaUrl = null, deferredInstall = null;
let acesso = { estado: 'verificando', mensagem: '' }; // verificando|liberado|bloqueado|erro
const estado = JSON.parse(localStorage.getItem('escuta-estado') || '{}');
estado.tema = estado.tema || 'claro'; estado.fonte = estado.fonte || 1.13; estado.espaco = estado.espaco || 1.65; estado.velocidade = estado.velocidade || 1; estado.rolagem = Math.min(120, Math.max(10, +estado.rolagem || 35)); estado.contraste = !!estado.contraste;
function salvar() { localStorage.setItem('escuta-estado', JSON.stringify(estado)); }
function aplicar() {
  document.documentElement.dataset.theme = estado.tema; document.documentElement.dataset.contraste = estado.contraste ? 'alto' : 'normal';
  document.documentElement.style.setProperty('--leitura', estado.fonte + 'rem');
  document.body.style.lineHeight = estado.espaco;
}
aplicar();
$('#btn-tema').onclick = () => { estado.tema = estado.tema === 'claro' ? 'escuro' : 'claro'; salvar(); aplicar(); };
let appInstalado = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; atualizarBotoesInstalar(); const m=document.querySelector('.modal-instalar .modal-instalar-dica'); if(m) m.textContent='Toque em Instalar agora para guardar a biblioteca na tela inicial.'; });
window.addEventListener('appinstalled', () => { appInstalado = true; deferredInstall = null; atualizarBotoesInstalar(); toast('E-book instalado. Abra pelo ícone na tela inicial para ler depois.'); });
function atualizarBotoesInstalar() {
  document.querySelectorAll('[data-install]').forEach(b => { b.hidden = appInstalado; });
  document.querySelectorAll('[data-install-note]').forEach(n => { n.hidden = !appInstalado; });
}
function botaoInstalar(rotulo = 'Instalar e-book para ler depois') {
  return appInstalado
    ? '<span class="aviso" data-install-note>✓ E-book instalado neste aparelho</span>'
    : `<button class="botao secundario" data-install>${rotulo}</button>`;
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
function toast(msg) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  document.body.append(t); setTimeout(() => t.remove(), 3200);
}

// ---- token de acesso e aparelho ----
function guardarTokenDaUrl() {
  const q = new URLSearchParams(location.search);
  const token = q.get('access');
  if (token) {
    localStorage.setItem('escuta-access-token', token);
    q.delete('access');
    const resto = q.toString();
    history.replaceState(null, '', location.pathname + (resto ? '?' + resto : '') + location.hash);
  }
}
function tokenSalvo() { return localStorage.getItem('escuta-access-token') || ''; }
function deviceId() {
  let id = localStorage.getItem('escuta-device-id');
  if (!id) {
    id = (crypto.randomUUID ? crypto.randomUUID()
      : [...crypto.getRandomValues(new Uint8Array(24))].map(b => b.toString(16).padStart(2, '0')).join(''));
    localStorage.setItem('escuta-device-id', id);
  }
  return id;
}
function livroEmCache() {
  try { return JSON.parse(localStorage.getItem('escuta-livro-esgotamento') || 'null'); }
  catch (_) { return null; }
}

// Baixa JSON + imagens pelas URLs assinadas e guarda para offline.
// As imagens ficam no Cache Storage sob chaves locais "conteudo/<arquivo>".
async function baixarConteudo(content) {
  const nomeJson = content['esgotamento.json'] ? 'esgotamento.json'
    : Object.keys(content).find(k => k.endsWith('.json'));
  if (!nomeJson) throw new Error('sem_json');
  const resp = await fetch(content[nomeJson]);
  if (!resp.ok) throw new Error('json_' + resp.status);
  const dados = await resp.json();
  const cache = ('caches' in window) ? await caches.open(CACHE_CONTEUDO) : null;
  const reescrever = src => {
    const nome = src.split('/').pop();
    return content[nome] ? 'conteudo/' + nome : src;
  };
  if (dados.cover) dados.cover = reescrever(dados.cover);
  for (const sec of dados.sections || []) {
    sec.html = sec.html.replace(/src="([^"]+)"/g, (m, src) => 'src="' + reescrever(src) + '"');
  }
  if (cache) {
    await Promise.all(Object.entries(content)
      .filter(([nome]) => !nome.endsWith('.json'))
      .map(async ([nome, url]) => {
        try {
          const r = await fetch(url);
          if (r.ok) await cache.put(new URL('conteudo/' + nome, location.href), r);
        } catch (_) { /* imagem tenta de novo na próxima abertura */ }
      }));
  }
  dados._urls = content; localStorage.setItem('escuta-livro-esgotamento', JSON.stringify(dados));
  return dados;
}

async function validarAcesso() {
  const token = tokenSalvo();
  if (!token) { acesso = { estado: 'bloqueado', mensagem: '' }; return; }
  try {
    const resp = await fetch(API + '/escuta-validate-access', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ access_token: token, device_id: deviceId() }),
    });
    const dados = await resp.json().catch(() => ({}));
    if (resp.ok && dados.valid) {
      if (dados.content && Object.keys(dados.content).length) {
        livro = await baixarConteudo(dados.content);
        capaUrl = livro.cover || null;
        acesso = { estado: 'liberado', mensagem: '' };
      } else {
        acesso = { estado: 'erro', mensagem: 'Seu acesso foi confirmado, mas o conteúdo ainda está sendo preparado. Tente de novo em alguns minutos.' };
      }
      return;
    }
    if (dados.error === 'device_limit') {
      acesso = { estado: 'bloqueado', mensagem: 'Este e-book já está liberado em outro aparelho. Cada compra funciona em 1 aparelho só. Se trocou de aparelho, peça ajuda pelo formulário de contato.' };
    } else if (resp.status === 401) {
      acesso = { estado: 'bloqueado', mensagem: 'Este link de acesso não foi reconhecido. Confira se abriu o link completo enviado ao e-mail da compra.' };
    } else {
      throw new Error('http_' + resp.status);
    }
  } catch (_) {
    // Sem rede ou servidor indisponível: se já baixou antes, lê offline.
    const cacheado = livroEmCache();
    if (cacheado) {
      livro = cacheado; capaUrl = livro.cover || null;
      acesso = { estado: 'liberado', mensagem: 'Você está lendo a cópia salva neste aparelho (sem conexão agora).' };
    } else {
      acesso = { estado: 'erro', mensagem: 'Não foi possível confirmar seu acesso agora. Confira a conexão e tente de novo.' };
    }
  }
}

async function compartilhar(dadosCompartilhar) {
  // Sempre página pública; nunca o link de acesso.
  const dados = dadosCompartilhar && dadosCompartilhar.url ? dadosCompartilhar
    : { title: 'Esgotamento: O cansaço que não passa', text: 'Leia a amostra gratuita de Esgotamento, da série Escuta do Cotidiano.', url: LINK_PUBLICO };
  try { if (navigator.share) { await navigator.share(dados); return; } throw 0; }
  catch (e) {
    if (e && e.name === 'AbortError') return;
    try { await navigator.clipboard.writeText(dados.url); toast('Link copiado.'); }
    catch (_) { prompt('Copie o link:', dados.url); }
  }
}
async function instalar() {
  if (appInstalado) { toast('O e-book já está instalado neste aparelho.'); atualizarBotoesInstalar(); return; }
  if (deferredInstall) {
    deferredInstall.prompt();
    const escolha = await deferredInstall.userChoice;
    deferredInstall = null;
    if (escolha && escolha.outcome === 'accepted') toast('Instalando… depois abra pelo ícone na tela inicial.');
    else toast('Instalação não concluída. Você pode tentar de novo por este botão ou pelo menu do navegador.');
  } else {
    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
    toast(ios
      ? 'No Safari, toque em Compartilhar e escolha “Adicionar à Tela de Início”.'
      : 'Seu navegador não mostrou a instalação automática. No menu (⋮), escolha “Instalar aplicativo” ou “Adicionar à tela inicial”.');
  }
}

function mostrarConviteInstalarAmostra() {
  if (appInstalado || document.querySelector('.modal-instalar-fundo')) return;
  const ultima = +localStorage.getItem('escuta-convite-instalar-amostra') || 0;
  if (Date.now() - ultima < 7 * 24 * 60 * 60 * 1000) return;
  const fundo = document.createElement('div');
  fundo.className = 'modal-instalar-fundo';
  fundo.innerHTML = `<section class="modal-instalar" role="dialog" aria-modal="true" aria-labelledby="modal-instalar-titulo">
   <span class="selo">Continue depois</span>
   <h2 id="modal-instalar-titulo">Instalar e-book para ler depois?</h2>
   <p>Guarde a biblioteca <strong>Escuta do Cotidiano</strong> na tela inicial e volte à amostra sem procurar o link.</p>
   <p class="modal-instalar-dica">${deferredInstall ? 'Toque em Instalar agora para guardar a biblioteca na tela inicial.' : 'Se o navegador não abrir a instalação automática, use o menu (⋮) e escolha “Instalar aplicativo” ou “Adicionar à tela inicial”. No iPhone: Compartilhar → “Adicionar à Tela de Início”.'}</p>
   <div class="botoes"><button class="botao" data-modal-install>Instalar agora</button>
   <button class="botao secundario" data-modal-close>Agora não</button></div></section>`;
  document.body.append(fundo);
  const fechar = () => { localStorage.setItem('escuta-convite-instalar-amostra', String(Date.now())); fundo.remove(); };
  fundo.querySelector('[data-modal-close]').onclick = fechar;
  fundo.addEventListener('click', e => { if (e.target === fundo) fechar(); });
  fundo.querySelector('[data-modal-install]').onclick = async () => {
    if (!deferredInstall) { fechar(); await instalar(); return; }
    fechar(); await instalar();
  };
  fundo.querySelector('[data-modal-install]').focus();
}
function ligarComuns() {
  document.querySelectorAll('[data-share]').forEach(b => b.onclick = () => compartilhar());
  document.querySelectorAll('[data-share-artigo]').forEach(b => b.onclick = () => {
    const a = artigos.find(x => x.slug === b.dataset.shareArtigo);
    // Deep link com ?artigo= (não #/artigo/): o fragmento se perde ao abrir
    // pelo app instalado e em alguns aplicativos, caindo na página geral.
    const url = 'https://giltonvasconcelos.github.io/links/biblioteca/?artigo=' + encodeURIComponent(b.dataset.shareArtigo);
    compartilhar({ title: a ? a.title : 'Artigo', text: (a && a.subtitle ? a.subtitle + '\n' : '') + url, url });
  });
  document.querySelectorAll('[data-install]').forEach(b => b.onclick = instalar);
}
async function carregarVolumes() { if (!volumes.length) volumes = await (await fetch('data/volumes.json')).json(); }
async function carregarArtigos() { if (!artigos.length) artigos = await (await fetch('data/artigos.json')).json(); }
function totalSecoes() { return livro && livro.sections ? livro.sections.length : 15; }
function progressoLivro() {
  const p = estado.progresso || {};
  return p.capitulo != null ? Math.round(((p.capitulo + 1) / totalSecoes()) * 100) : 0;
}

function abasBiblioteca(ativa) {
  const aba = (id, rotulo) => `<a class="aba${ativa === id ? ' ativa' : ''}" href="#/${id}" ${ativa === id ? 'aria-current="page"' : ''}>${rotulo}</a>`;
  return `<nav class="abas" aria-label="Séries da biblioteca">${aba('artigos', 'Artigos')}${aba('ebooks', 'E-books')}${aba('livros', 'Livros')}</nav>`;
}
function menuInferior(ativa) {
  const item = (id, rotulo, icone) => `<a href="#/${id}" class="${ativa === id ? 'ativo' : ''}" ${ativa === id ? 'aria-current="page"' : ''}><span aria-hidden="true">${icone}</span>${rotulo}</a>`;
  return `<nav class="menu-inferior" aria-label="Biblioteca">${item('biblioteca', 'Início', '⌂')}${item('artigos', 'Artigos', '☰')}${item('ebooks', 'E-books', '▦')}${item('livros', 'Livros', '▤')}${item('contato', 'Contato', '✉')}</nav>`;
}
function blocoContato(assunto) {
  return `<section class="bloco-contato"><h2>Fale com Gilton</h2>
 <p>Dúvida sobre este conteúdo, o e-book ou o atendimento? Escreva pelo formulário — a resposta chega ao e-mail que você informar.</p>
 <div class="botoes"><a class="botao" href="#/contato${assunto ? '?assunto=' + encodeURIComponent(assunto) : ''}">Formulário de contato</a></div></section>`;
}
function telaContato() {
  const m = location.hash.match(/[?&]assunto=([^&]+)/);
  const assunto = m ? decodeURIComponent(m[1]) : 'Livro e e-books';
  const opcoes = ['Livro e e-books', 'Artigos da biblioteca', 'Sessão inicial gratuita (30 min)', 'Atendimento clínico', 'Outro assunto'];
  app.innerHTML = `<section class="leitor contato-tela"><span class="selo">Contato</span>
 <h1>Vamos conversar?</h1>
 <p class="sub">Preencha e envie: a resposta chega ao e-mail que você informar. Não envie relatos clínicos pelo formulário. Em crise: <strong>CVV 188</strong> · <strong>SAMU 192</strong>.</p>
 <form class="form-contato" id="form-contato-bib" novalidate>
 <label for="ct-nome">Seu nome</label>
 <input id="ct-nome" autocomplete="name" required maxlength="120">
 <label for="ct-email">Seu e-mail para retorno</label>
 <input id="ct-email" type="email" autocomplete="email" required>
 <label for="ct-assunto">Assunto</label>
 <select id="ct-assunto">${opcoes.map(o => `<option${o === assunto ? ' selected' : ''}>${o}</option>`).join('')}</select>
 <label for="ct-mensagem">Sua mensagem</label>
 <textarea id="ct-mensagem" rows="6" required maxlength="4000" placeholder="Conte, em poucas linhas, o que você procura…"></textarea>
 <label class="consent"><input id="ct-consentimento" type="checkbox" required>
 <span>Autorizo o uso dos meus dados apenas para retorno deste contato (LGPD).</span></label>
 <p class="erro" id="ct-erro" role="alert"></p>
 <p class="sucesso" id="ct-status" role="status"></p>
 <button class="botao" type="submit" id="ct-enviar">Enviar mensagem</button>
 </form>
 <section class="redes-contato" aria-labelledby="redes-titulo">
 <h2 id="redes-titulo">Redes sociais</h2>
 <p>Acompanhe os conteúdos e fale pelos canais oficiais:</p>
 <div class="redes-grade">
 <a class="rede-card" href="https://www.instagram.com/gilton__vasconcelos/" target="_blank" rel="noopener" aria-label="Instagram de Gilton Vasconcelos, abre em nova aba"><span class="rede-icone" aria-hidden="true">◎</span><span><strong>Instagram</strong><small>@gilton__vasconcelos · psicanálise e saúde mental</small></span><span aria-hidden="true">›</span></a>
 <a class="rede-card" href="https://facebook.com/gilton.leonice" target="_blank" rel="noopener" aria-label="Facebook de Gilton Bezerra de Vasconcelos, abre em nova aba"><span class="rede-icone" aria-hidden="true">f</span><span><strong>Facebook</strong><small>Gilton Bezerra de Vasconcelos · @gilton.leonice</small></span><span aria-hidden="true">›</span></a>
 <a class="rede-card" href="https://www.youtube.com/@giltonvasconcelos9806" target="_blank" rel="noopener" aria-label="YouTube de Gilton Vasconcelos, abre em nova aba"><span class="rede-icone" aria-hidden="true">▶</span><span><strong>YouTube</strong><small>@giltonvasconcelos9806 · podcast Conexões e vídeos</small></span><span aria-hidden="true">›</span></a>
 </div></section>
 <div class="botoes"><a class="botao secundario" href="#/biblioteca">Voltar à biblioteca</a></div>
 </section>${menuInferior('contato')}`;
  const form = $('#form-contato-bib'), erro = $('#ct-erro'), status = $('#ct-status'), enviar = $('#ct-enviar');
  form.onsubmit = async e => {
    e.preventDefault(); erro.textContent = ''; status.textContent = '';
    const nome = $('#ct-nome').value.trim(), email = $('#ct-email').value.trim().toLowerCase();
    const assuntoSel = $('#ct-assunto').value, mensagem = $('#ct-mensagem').value.trim();
    if (!nome) { erro.textContent = 'Informe seu nome.'; return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { erro.textContent = 'Confira o e-mail: ele precisa estar completo.'; return; }
    if (!mensagem) { erro.textContent = 'Escreva sua mensagem.'; return; }
    if (!$('#ct-consentimento').checked) { erro.textContent = 'Marque a autorização para enviarmos.'; return; }
    enviar.disabled = true; enviar.textContent = 'Enviando…';
    try {
      const resp = await fetch('https://formspree.io/f/xaejdzpy', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ nome, contato: email, email, assunto: assuntoSel, mensagem,
          subject: '[Biblioteca] ' + assuntoSel + ' — ' + nome, pagina: location.pathname + location.hash }),
      });
      if (!resp.ok) throw new Error('falha');
      form.reset(); status.textContent = 'Mensagem enviada. Obrigado pelo contato — retorno em horário comercial.';
    } catch (_) {
      erro.textContent = 'Não foi possível enviar agora. Tente pelo Instagram @gilton__vasconcelos.';
    } finally { enviar.disabled = false; enviar.textContent = 'Enviar mensagem'; }
  };
  ligarComuns(); window.scrollTo(0, 0);
}
function cardArtigo(a) {
  return `<article class="card-artigo" data-busca="${(a.title + ' ' + a.tag + ' ' + a.subtitle).toLowerCase()}">
 <a class="card-artigo-img" href="#/artigo/${a.slug}"><img src="${a.image}" alt="" loading="lazy"><span class="ouvir-pill">♪ Ouvir</span></a>
 <p class="card-artigo-tag">${a.tag} · ${a.minutes} min</p>
 <h3><a href="#/artigo/${a.slug}">${a.title}</a></h3><p>${a.subtitle}</p>
 <div class="botoes"><a class="botao" href="#/artigo/${a.slug}">Ler</a>
 <a class="botao secundario" href="#/artigo/${a.slug}" data-ouvir-artigo="${a.slug}">♪ Ouvir</a></div></article>`;
}
function cardVolume(v, liberado, p) {
  return `<article class="card" data-busca="${(v.title + ' ' + v.subtitle).toLowerCase()}">
 ${(window.CAPAS && window.CAPAS[v.id])
    ? `<img class="capa-real" src="${window.CAPAS[v.id]}" alt="Capa de ${v.title}">`
    : `<div class="capa-placeholder"><div><strong>${v.title}</strong><span>${v.subtitle}</span></div></div>`}
 <h2>${v.title}</h2><p>${v.subtitle}</p>
 ${v.id === 'esgotamento'
    ? (liberado
      ? `<p><strong>Liberado para você</strong>${p ? ` · ${progressoLivro()}% lido` : ''}</p><div class="botoes">
 <a class="botao" href="#/ler/esgotamento/${p ? p.capitulo : 0}">${p ? 'Continuar leitura' : 'Iniciar leitura'}</a>
 ${botaoInstalar()}
 <a class="botao secundario" href="#/sumario">Sumário</a>
 <button class="botao secundario" data-share>Compartilhar</button></div>`
      : `<div class="botoes">
 <a class="botao" href="#/amostra">Ler amostra grátis</a>
 <a class="botao secundario" href="${LINK_PUBLICO}">Comprar — R$ 10,32</a></div>`)
    : `<div class="botoes"><button class="botao secundario" disabled>Em breve</button></div>`}
 </article>`;
}
function avisosAcesso(liberado) {
  return `${acesso.estado === 'verificando' ? '<div class="aviso">Confirmando seu acesso…</div>' : ''}
 ${acesso.mensagem ? `<div class="aviso">${acesso.mensagem}</div>` : ''}
 ${!liberado && acesso.estado !== 'verificando' ? `<div class="aviso"><strong>Esgotamento</strong> fica liberado aqui depois da compra.
 <p>Compreu? Abra o link enviado ao seu e-mail, ou cole o código em “Tenho um código”.</p>
 <div class="botoes"><a class="botao" href="#/amostra">Ler a amostra gratuita</a>
 <a class="botao secundario" href="${LINK_PUBLICO}">Comprar — R$ 10,32</a>
 <a class="botao secundario" href="#/meus-ebooks">Meus e-books</a></div></div>` : ''}`;
}
function ligarBuscaBiblioteca() {
  const campo = $('#busca-biblioteca'); if (!campo) return;
  campo.oninput = () => {
    const termo = campo.value.trim().toLowerCase();
    document.querySelectorAll('[data-busca]').forEach(c => {
      c.hidden = !!termo && !c.dataset.busca.includes(termo);
    });
  };
  document.querySelectorAll('[data-ouvir-artigo]').forEach(b => b.onclick = () =>
    localStorage.setItem('escuta-ouvir-artigo', b.dataset.ouvirArtigo));
}
async function biblioteca() {
  await Promise.all([carregarVolumes(), carregarArtigos()]);
  const p = estado.progresso, liberado = acesso.estado === 'liberado' && livro;
  const destaques = ['o-sujeito-cansado', 'a-mensagem-que-nao-foi-respondida', 'estou-bem-mas-nao-estou-curada']
    .map(slug => artigos.find(a => a.slug === slug)).filter(Boolean);
  const ultimo = estado.ultimoArtigo;
  const continuar = liberado && p
    ? `<a class="continue-lendo" href="#/ler/esgotamento/${p.capitulo}"><strong>Esgotamento</strong><span>${progressoLivro()}% lido · continuar leitura</span><span class="continue-barra"><span style="width:${progressoLivro()}%"></span></span></a>`
    : (ultimo ? `<a class="continue-lendo" href="#/artigo/${ultimo.slug}"><strong>${ultimo.titulo}</strong><span>Artigo · continuar lendo</span></a>`
      : `<a class="continue-lendo" href="#/amostra"><strong>Esgotamento</strong><span>Capítulo 1 · amostra grátis</span></a>`);
  app.innerHTML = `<section class="hero-biblioteca">
 <div class="hero-linha"><div><h1>Biblioteca</h1><p class="sub">Artigos, e-books e livros de Gilton Vasconcelos</p></div>
 <button class="botao instalar-topo" data-install>Instalar</button></div>
 <label class="busca-biblioteca"><span class="sr-only">Buscar título ou tema</span>
 <input id="busca-biblioteca" type="search" placeholder="Buscar título ou tema…"></label>
 ${abasBiblioteca('')}
 </section>
 <section class="secao-biblioteca"><div class="secao-cab"><h2>Meus e-books</h2><a href="#/meus-ebooks">Abrir ›</a></div>
 ${liberado
   ? `<a class="continue-lendo" href="#/ler/esgotamento/${p ? p.capitulo : 0}"><strong>Esgotamento</strong><span>Liberado neste aparelho · ${progressoLivro()}% lido</span></a>`
   : `<a class="continue-lendo" href="#/meus-ebooks"><strong>Já comprou?</strong><span>Entre com o código enviado ao e-mail da compra</span></a>`}</section>
 <section class="secao-biblioteca"><h2>Continue lendo</h2>${continuar}</section>
 <section class="secao-biblioteca"><div class="secao-cab"><h2>Artigos</h2><a href="#/artigos">Ver todos ›</a></div>
 <p class="sub">Do Amor e Psicanálise · leitura e áudio grátis</p>
 <div class="grade-artigos">${destaques.map(cardArtigo).join('')}</div></section>
 <section class="secao-biblioteca"><div class="secao-cab"><h2>E-books</h2><a href="#/ebooks">Ver todos ›</a></div>
 <p class="sub">Série Escuta do Cotidiano</p>
 <div class="grade">${volumes.slice(0, 3).map(v => cardVolume(v, liberado, p)).join('')}</div></section>
 <section class="secao-biblioteca"><div class="secao-cab"><h2>Livros</h2><a href="#/livros">Ver todos ›</a></div>
 <article class="card-livro" data-busca="o sistema emocional humano livro">
 <h3>O Sistema Emocional Humano</h3><p>Livro em preparação · 69 capítulos</p>
 <a class="botao" href="#/livros">Em breve</a></article></section>
 <div class="botoes botoes-topo">
 <button class="botao secundario" data-share>Compartilhar amostra</button>
 <a class="botao secundario" href="#/meus-ebooks">Meus e-books</a></div>
 ${avisosAcesso(liberado)}
 ${menuInferior('biblioteca')}`;
  ligarComuns(); ligarBuscaBiblioteca(); atualizarBotoesInstalar(); window.scrollTo(0, 0);
}
async function telaArtigos() {
  await carregarArtigos();
  app.innerHTML = `<section class="hero-biblioteca"><h1>Artigos</h1>
 <p class="sub">Matérias do Amor e Psicanálise · leitura e áudio grátis</p>
 <label class="busca-biblioteca"><span class="sr-only">Buscar artigo</span>
 <input id="busca-biblioteca" type="search" placeholder="Buscar título ou tema…"></label>
 ${abasBiblioteca('artigos')}</section>
 <section class="grade-artigos grade-artigos-todos">${artigos.map(cardArtigo).join('')}</section>
 ${menuInferior('artigos')}`;
  ligarComuns(); ligarBuscaBiblioteca(); window.scrollTo(0, 0);
}
async function telaEbooks() {
  await carregarVolumes();
  const p = estado.progresso, liberado = acesso.estado === 'liberado' && livro;
  app.innerHTML = `<section class="hero-biblioteca"><h1>E-books</h1>
 <p class="sub">Série Escuta do Cotidiano · amostra grátis e compra direta</p>
 ${abasBiblioteca('ebooks')}</section>
 <section class="grade">${volumes.map(v => cardVolume(v, liberado, p)).join('')}</section>
 <div class="botoes botoes-topo">
 <button class="botao secundario" data-share>Compartilhar amostra</button>
 <a class="botao secundario" href="#/meus-ebooks">Meus e-books</a></div>
 ${avisosAcesso(liberado)}
 ${blocoContato('Livro e e-books')}
 ${menuInferior('ebooks')}`;
  ligarComuns(); window.scrollTo(0, 0);
}
function telaLivros() {
  app.innerHTML = `<section class="hero-biblioteca"><h1>Livros</h1>
 <p class="sub">Livros de Gilton Vasconcelos, separados dos e-books</p>
 ${abasBiblioteca('livros')}</section>
 <article class="card-livro"><span class="selo">Em preparação · 2027</span>
 <h2>O Sistema Emocional Humano</h2>
 <p>Livro de reflexões sobre a existência: 69 capítulos sobre as emoções que nos movem — amizade, amor, medo, alegria — em linguagem simples. Em revisão; lançamento previsto para março de 2027.</p>
 <div class="botoes"><a class="botao" href="https://giltonvasconcelos.github.io/amorepsicanalise/artigos/o-sistema-emocional-humano/">Conhecer o livro no site</a>
 <button class="botao secundario" disabled>Em breve</button></div>
 ${blocoContato('Livro e e-books')}</article>
 ${menuInferior('livros')}`;
  ligarComuns(); window.scrollTo(0, 0);
}
async function telaArtigo(slug) {
  await carregarArtigos();
  const a = artigos.find(x => x.slug === slug);
  if (!a) {
    app.innerHTML = `<section class="leitor"><h1>Artigo não encontrado</h1>
 <div class="botoes"><a class="botao" href="#/artigos">Ver os artigos</a></div></section>${menuInferior('artigos')}`;
    return;
  }
  estado.ultimoArtigo = { slug: a.slug, titulo: a.title }; salvar();
  const idx = artigos.indexOf(a), proximo = artigos[(idx + 1) % artigos.length];
  app.innerHTML = `<article class="leitor artigo-aberto">
 <div class="leitura-topo">${barraSuperior(!!a.audio, { href: '#/artigos', rotulo: 'Artigos', aria: 'Voltar aos artigos', shareArtigo: a.slug })}
 ${barraAcessibilidade(a.audio, 'este artigo')}</div>
 <span class="selo">Artigo · Amor e Psicanálise</span>
 <h1>${a.title}</h1>
 <p class="sub">${a.subtitle}</p>
 <p class="artigo-meta">Por Gilton Vasconcelos · ${a.minutes} min de leitura ${a.audio ? ' · áudio grátis' : ''}</p>
 <div class="amostra-texto artigo-texto">${a.html}</div>
 ${a.youtube ? `<section class="bloco-contato"><h2>Podcast Conexões</h2><p>Este artigo é a versão em texto do episódio. Assista ao episódio completo no YouTube.</p><div class="botoes"><a class="botao" href="${a.youtube}" target="_blank" rel="noopener">▶ Assistir ao episódio no YouTube</a></div></section>` : ''}
 <div class="aviso"><strong>Continue a conversa:</strong> leia o próximo artigo,
 <a href="#/artigo/${proximo.slug}">${proximo.title}</a>, ou conheça o
 <a href="https://giltonvasconcelos.github.io/amorepsicanalise/servicos.html">atendimento clínico</a>.
 Conteúdo reflexivo sobre saúde mental; não substitui acompanhamento profissional.</div>
 ${blocoContato('Artigos da biblioteca')}
 <div class="botoes"><a class="botao secundario" href="#/artigos">Todos os artigos</a>
 <button class="botao secundario" data-share-artigo="${a.slug}">Compartilhar</button></div>
 </article>${menuInferior('artigos')}`;
  ligarComuns(); ligarAcessibilidade(); window.scrollTo(0, 0);
  if (localStorage.getItem('escuta-ouvir-artigo') === a.slug) {
    localStorage.removeItem('escuta-ouvir-artigo');
    const btn = $('#btn-ouvir'); if (btn) btn.click();
  }
}

// ---- Player de voz (Voz A) + barra de acessibilidade ----
function barraAcessibilidade(audioSrc, rotuloAudio, extras) {
  const vels = [0.75, 0.9, 1, 1.15, 1.3, 1.5, 1.75, 2];
  return `<div class="barra-acess fechada" id="painel-acessibilidade" role="region" aria-label="Ajustes de leitura">
  <div class="acess-linha">
   <button id="fonte-menos" aria-label="Diminuir letra">A−</button>
   <button id="fonte-mais" aria-label="Aumentar letra">A+</button>
   <button id="btn-tema-leitura" aria-label="Alternar tema claro ou escuro">${estado.tema==='escuro'?'☀ Claro':'◐ Tema'}</button>
   <button id="btn-contraste" aria-pressed="${estado.contraste}">Contraste</button>
   <button id="espaco">Espaço</button>
  </div>
  <div class="acess-linha rolagem-auto">
   <label class="vel rolagem-vel" for="sel-rolagem">Velocidade da rolagem
    <input id="sel-rolagem" type="range" min="10" max="120" step="5" value="${estado.rolagem}" aria-label="Velocidade da rolagem automática" aria-valuetext="${estado.rolagem} pixels por segundo">
   </label>
   <output id="rolagem-valor" for="sel-rolagem" aria-live="polite">${estado.rolagem}px/s</output>
  </div>
  <p id="rolagem-status" class="rolagem-status" role="status" aria-live="polite">Use Rolar e − / + na barra superior. Para pausar, toque ou arraste a tela.</p>
  ${audioSrc ? `<div class="acess-linha player-voz">
   <label class="vel">Velocidade da voz
    <select id="sel-velocidade" aria-label="Velocidade da voz">
     ${vels.map(v => `<option value="${v}"${v === estado.velocidade ? ' selected' : ''}>${String(v).replace('.', ',')}×</option>`).join('')}
    </select></label>
   <span id="audio-tempo" class="audio-tempo" aria-live="off"></span>
  </div>
  <input id="audio-progresso" type="range" min="0" max="100" value="0" step="0.1" aria-label="Progresso do áudio">
  <audio id="audio-capitulo" ${audioSrc && audioSrc.b64 ? `data-b64="${audioSrc.b64}"` : `src="${audioSrc}"`} preload="none"></audio>` : ''}
  ${extras ? `<div class="acess-linha acess-extras">${extras}</div>` : ''}
 </div>`;
}
const ICONE_LIVROS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h5v16H5zM14 4h5v16h-5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
const ICONE_ENVIAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="12" r="2.6" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="17" cy="5" r="2.6" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="17" cy="19" r="2.6" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8.3 10.8 14.7 6.4M8.3 13.2l6.4 4.4" stroke="currentColor" stroke-width="2"/></svg>';
function barraSuperior(temAudio, voltar) {
  const v = voltar || { href: '#/biblioteca', rotulo: 'Livros', aria: 'Biblioteca' };
  return `<div class="barra-leitura" role="toolbar" aria-label="Controles de leitura">
 <a class="barra-icone" href="${v.href}" aria-label="${v.aria}">${ICONE_LIVROS}<span>${v.rotulo}</span></a>
 <button class="barra-icone" ${v.shareArtigo ? `data-share-artigo="${v.shareArtigo}"` : 'data-share'} aria-label="Compartilhar">${ICONE_ENVIAR}<span>Enviar</span></button>
 <button id="btn-acessibilidade" aria-expanded="false" aria-controls="painel-acessibilidade" aria-label="Ajustes de letra e aparência">Letra</button>
 <button id="btn-rolagem" class="rolar-fixo" aria-pressed="false" aria-label="Iniciar rolagem automática da leitura" title="Rolagem automática">▶ Rolar</button>
 <button id="rolagem-menos" class="rolagem-passo" aria-label="Diminuir velocidade da rolagem">−</button>
 <button id="rolagem-mais" class="rolagem-passo" aria-label="Aumentar velocidade da rolagem">+</button>
 ${temAudio ? '<button id="btn-ouvir" class="ouvir-topo" aria-label="Ouvir com a voz acolhedora">♪ Ouvir</button>' : ''}
</div>`;
}
function ligarAcessibilidade() {
  const barraEl=document.querySelector('.barra-acess');
  const topoEl=document.querySelector('.leitura-topo');
  const btnAcess=document.querySelector('#btn-acessibilidade');
  let timerFechar=null;
  const fecharPainel=()=>{if(!barraEl||barraEl.classList.contains('fechada'))return;barraEl.classList.add('fechada');if(btnAcess){btnAcess.setAttribute('aria-expanded','false');btnAcess.textContent='Letra'}};
  const agendarFechar=()=>{clearTimeout(timerFechar);timerFechar=setTimeout(fecharPainel,2600)};
  if(btnAcess&&barraEl){btnAcess.onclick=()=>{const abrir=barraEl.classList.contains('fechada');barraEl.classList.toggle('fechada',!abrir);if(topoEl)topoEl.classList.remove('oculta');btnAcess.setAttribute('aria-expanded',String(abrir));btnAcess.textContent=abrir?'Fechar':'Letra';clearTimeout(timerFechar);if(abrir)agendarFechar()}}
  if(topoEl){
    let ultimoY=window.scrollY,timer=null;
    const painelAberto=()=>barraEl&&!barraEl.classList.contains('fechada');
    const mostrar=()=>{topoEl.classList.remove('oculta');clearTimeout(timer);timer=setTimeout(()=>{if(window.scrollY>140&&!painelAberto())topoEl.classList.add('oculta')},2600)};
    const aoRolar=()=>{const y=window.scrollY;if(y<80){topoEl.classList.remove('oculta');clearTimeout(timer)}else if(y>ultimoY+8&&!painelAberto()){topoEl.classList.add('oculta');clearTimeout(timer)}else if(y<ultimoY-8){mostrar()}ultimoY=y};
    window.addEventListener('scroll',aoRolar,{passive:true});
    topoEl.addEventListener('pointerdown',()=>{clearTimeout(timer)});
    topoEl.addEventListener('pointerup',mostrar);
    mostrar();
  }
  window._fecharPainelLetra=agendarFechar;
  const bt=document.querySelector('#btn-tema-leitura');
  if(bt)bt.onclick=()=>{estado.tema=estado.tema==='claro'?'escuro':'claro';salvar();aplicar();bt.textContent=estado.tema==='escuro'?'☀ Claro':'◐ Tema';toast(estado.tema==='escuro'?'Tema escuro ligado.':'Tema claro ligado.');window._fecharPainelLetra&&window._fecharPainelLetra()};
  const fm = $('#fonte-menos'), fM = $('#fonte-mais'), bc = $('#btn-contraste'), es = $('#espaco');
  if (fm) fm.onclick = () => { estado.fonte = Math.max(.95, +(estado.fonte - .08).toFixed(2)); salvar(); aplicar(); window._fecharPainelLetra&&window._fecharPainelLetra(); };
  if (fM) fM.onclick = () => { estado.fonte = Math.min(1.7, +(estado.fonte + .08).toFixed(2)); salvar(); aplicar(); window._fecharPainelLetra&&window._fecharPainelLetra(); };
  if (bc) bc.onclick = () => { estado.contraste = !estado.contraste; bc.setAttribute('aria-pressed', estado.contraste); salvar(); aplicar(); toast(estado.contraste ? 'Contraste alto ligado.' : 'Contraste normal.'); window._fecharPainelLetra&&window._fecharPainelLetra(); };
  if (es) es.onclick = () => { estado.espaco = estado.espaco < 1.8 ? 1.95 : 1.55; salvar(); aplicar(); toast('Espaçamento ajustado.'); window._fecharPainelLetra&&window._fecharPainelLetra(); };
  // ---- Rolagem automática acessível ----
  if (window._rolagemCleanup) window._rolagemCleanup();
  const btnRolar = $('#btn-rolagem'), selRolar = $('#sel-rolagem'), valorRolar = $('#rolagem-valor'), statusRolar = $('#rolagem-status');
  if (btnRolar && selRolar) {
    let rolando = false, raf = null, ultimoTempo = null, resto = 0;
    const atualizarRotulo = () => {
      valorRolar.textContent = estado.rolagem + 'px/s';
      selRolar.setAttribute('aria-valuetext', estado.rolagem + ' pixels por segundo');
    };
    const parar = (mensagem, mostrarBarra = true) => {
      if (!rolando && !raf) return;
      rolando = false; ultimoTempo = null; resto = 0;
      if (raf) cancelAnimationFrame(raf); raf = null;
      btnRolar.textContent = '▶ Rolar';
      btnRolar.setAttribute('aria-pressed', 'false');
      btnRolar.setAttribute('aria-label', 'Iniciar rolagem automática da leitura');
      if (mensagem) statusRolar.textContent = mensagem;
      if (mostrarBarra && topoEl) topoEl.classList.remove('oculta');
    };
    const passo = agora => {
      if (!rolando) return;
      if (ultimoTempo == null) ultimoTempo = agora;
      const delta = Math.min(100, agora - ultimoTempo); ultimoTempo = agora;
      resto += estado.rolagem * delta / 1000;
      const mover = Math.floor(resto); resto -= mover;
      if (mover) window.scrollBy(0, mover);
      const fim = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      if (fim) { parar('Fim da página. Rolagem automática pausada.'); toast('Fim da página.'); return; }
      raf = requestAnimationFrame(passo);
    };
    const iniciar = () => {
      if (window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2) {
        statusRolar.textContent = 'Você já está no fim da página. Volte um pouco para rolar de novo.'; return;
      }
      rolando = true; ultimoTempo = null; resto = 0;
      btnRolar.textContent = '⏸ Pausar';
      btnRolar.setAttribute('aria-pressed', 'true');
      btnRolar.setAttribute('aria-label', 'Pausar rolagem automática da leitura');
      statusRolar.textContent = 'Rolando sozinho a ' + estado.rolagem + ' pixels por segundo. Toque ou arraste a tela para pausar.';
      raf = requestAnimationFrame(passo);
    };
    btnRolar.onclick = () => rolando ? parar('Rolagem automática pausada.') : iniciar();
    const definirVelocidade = v => {
      estado.rolagem = Math.min(120, Math.max(10, v)); salvar();
      selRolar.value = estado.rolagem; atualizarRotulo();
      statusRolar.textContent = (rolando ? 'Rolando sozinho a ' : 'Velocidade da rolagem: ') + estado.rolagem + ' pixels por segundo.';
      toast('Rolagem: ' + estado.rolagem + 'px/s');
    };
    selRolar.oninput = () => definirVelocidade(+selRolar.value);
    const btnMenos = $('#rolagem-menos'), btnMais = $('#rolagem-mais');
    if (btnMenos) btnMenos.onclick = () => definirVelocidade(estado.rolagem - 10);
    if (btnMais) btnMais.onclick = () => definirVelocidade(estado.rolagem + 10);
    const pausarPorToque = e => {
      if (!rolando) return;
      if (e.target.closest('.leitura-topo')) return;
      parar('Rolagem pausada pelo seu toque. Toque em Rolar na barra superior para continuar.');
    };
    const pausarPorTecla = e => {
      if (rolando && ['ArrowDown','ArrowUp','PageDown','PageUp','Home','End',' '].includes(e.key) && !e.target.closest('.leitura-topo')) {
        parar('Rolagem pausada pelo teclado. Toque em Rolar na barra superior para continuar.');
      }
    };
    const aoOcultar = () => { if (document.hidden) parar('Rolagem pausada porque a página saiu da tela.'); };
    const aoTrocarRota = () => parar('', false);
    document.addEventListener('pointerdown', pausarPorToque, { passive: true });
    document.addEventListener('touchstart', pausarPorToque, { passive: true });
    window.addEventListener('wheel', pausarPorToque, { passive: true });
    document.addEventListener('keydown', pausarPorTecla);
    document.addEventListener('visibilitychange', aoOcultar);
    window.addEventListener('hashchange', aoTrocarRota);
    window._rolagemCleanup = () => {
      parar('', false);
      document.removeEventListener('pointerdown', pausarPorToque);
      document.removeEventListener('touchstart', pausarPorToque);
      window.removeEventListener('wheel', pausarPorToque);
      document.removeEventListener('keydown', pausarPorTecla);
      document.removeEventListener('visibilitychange', aoOcultar);
      window.removeEventListener('hashchange', aoTrocarRota);
      window._rolagemCleanup = null;
    };
    atualizarRotulo();
  }
  const audio = $('#audio-capitulo'); if (!audio) return;
  const btn = $('#btn-ouvir'), sel = $('#sel-velocidade'), prog = $('#audio-progresso'), tempo = $('#audio-tempo');
  audio.playbackRate = estado.velocidade;
  const fmt = t => isFinite(t) ? Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0') : '--:--';
  btn.onclick = async () => {
    if (!audio.paused) { audio.pause(); return; }
    try {
      if (audio.dataset.b64 && !audio.src) {
        btn.textContent = '… Voz';
        const txt = await (await fetch(audio.dataset.b64)).text();
        const bin = atob(txt.replace(/\s/g, '')); const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        audio.src = URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));
        audio.playbackRate = estado.velocidade;
      }
      if (audio.ended) audio.currentTime = 0;
      await audio.play();
    } catch (_) { btn.textContent = '♪ Ouvir'; toast('Não foi possível tocar o áudio agora. Confira a conexão.'); }
  };
  audio.onplay = () => { btn.textContent = '⏸ Pausar'; };
  audio.onpause = () => { btn.textContent = audio.ended ? '↻ Ouvir' : '▶ Seguir'; };
  audio.onended = () => { btn.textContent = '↻ Ouvir'; };
  audio.ontimeupdate = () => {
    if (audio.duration) prog.value = (audio.currentTime / audio.duration) * 100;
    tempo.textContent = fmt(audio.currentTime) + ' / ' + fmt(audio.duration);
  };
  audio.onloadedmetadata = () => { tempo.textContent = '0:00 / ' + fmt(audio.duration); };
  prog.oninput = () => { if (audio.duration) audio.currentTime = (prog.value / 100) * audio.duration; };
  sel.onchange = () => { estado.velocidade = +sel.value; audio.playbackRate = estado.velocidade; salvar(); toast('Velocidade da voz: ' + sel.options[sel.selectedIndex].text); };
}

function extrasLeitor() {
  return `<a href="#/sumario">Sumário</a><a href="#/buscar">Buscar</a><button id="marcador">Marcador</button><a href="#/ajuda">Ajuda</a>`;
}
function semAcesso() {
  app.innerHTML = `<section class="leitor"><h1>Acesso necessário</h1>
 <div class="aviso">${acesso.mensagem || 'Este e-book fica liberado depois da compra, pelo link enviado ao seu e-mail.'}</div>
 <div class="botoes"><a class="botao" href="#/amostra">Ler a amostra gratuita</a>
 <a class="botao secundario" href="${LINK_PUBLICO}">Comprar — R$ 10,32</a>
 <a class="botao secundario" href="#/meus-ebooks">Meus e-books</a>
 <a class="botao secundario" href="#/biblioteca">Biblioteca</a></div></section>`;
  ligarComuns();
}
async function leitor(cap) {
  if (!livro) return semAcesso();
  cap = Math.max(0, Math.min(livro.sections.length - 1, +cap || 0));
  const sec = livro.sections[cap];
  const audioNome = 'audio-' + String(cap).padStart(2, '0') + '.mp3';
  const audioSrc = (livro._urls && livro._urls[audioNome]) || null;
  app.innerHTML = `<article class="leitor"><div class="leitura-topo">${barraSuperior(!!audioSrc)}${barraAcessibilidade(audioSrc, 'este capítulo', extrasLeitor())}</div>
 <p class="sub">${livro.title} · ${cap + 1} de ${livro.sections.length}</p>
 ${sec.html}
 <div class="nav-cap">
 ${cap > 0 ? `<a class="botao secundario" href="#/ler/esgotamento/${cap - 1}">← Anterior</a>` : '<span></span>'}
 ${cap < livro.sections.length - 1 ? `<a class="botao" href="#/ler/esgotamento/${cap + 1}">Próximo →</a>` : `<a class="botao" href="#/final">Página final →</a>`}
 </div>${blocoContato('Livro e e-books')}</article>${menuInferior('ebooks')}`;
  ligarComuns();
  ligarAcessibilidade();
  $('#marcador').onclick = () => { estado.marcador = { capitulo: cap, titulo: sec.title }; salvar(); toast('Marcador salvo: ' + sec.title); };
  const salvo = estado.progresso;
  window.scrollTo(0, salvo && salvo.capitulo === cap ? salvo.scroll || 0 : 0);
  clearTimeout(window._prog);
  window._prog = setTimeout(() => { estado.progresso = { capitulo: cap, scroll: window.scrollY }; salvar(); }, 300);
}
async function sumario() {
  if (!livro) return semAcesso();
  const atual = estado.progresso?.capitulo;
  app.innerHTML = `<section class="leitor"><h1>Sumário</h1><p class="sub">Esgotamento: O cansaço que não passa</p>
 ${estado.marcador ? `<div class="aviso">Marcador: <a href="#/ler/esgotamento/${estado.marcador.capitulo}">${estado.marcador.titulo}</a></div>` : ''}
 <ol class="sumario">${livro.sections.map((s, i) => `<li><a class="${i === atual ? 'atual' : ''}" href="#/ler/esgotamento/${i}">${s.title}</a></li>`).join('')}</ol>
 <div class="botoes"><a class="botao secundario" href="#/biblioteca">Voltar à biblioteca</a><button class="botao secundario" data-share>Compartilhar amostra</button></div></section>`;
  ligarComuns(); window.scrollTo(0, 0);
}
async function buscar() {
  if (!livro) return semAcesso();
  app.innerHTML = `<section class="leitor"><h1>Buscar no livro</h1><label for="q">Palavra ou trecho</label>
 <input id="q" type="search" placeholder="Ex.: descanso, culpa, torneira"><div id="resultados"></div>
 <div class="botoes"><a class="botao secundario" href="#/biblioteca">Biblioteca</a></div></section>`;
  const q = $('#q'); q.focus();
  q.oninput = () => {
    const termo = q.value.trim().toLowerCase(); const box = $('#resultados');
    if (termo.length < 3) { box.innerHTML = ''; return; }
    const achados = livro.sections.map((s, i) => ({ s, i, texto: s.html.replace(/<[^>]+>/g, ' ') }))
      .filter(x => x.texto.toLowerCase().includes(termo));
    box.innerHTML = achados.length ? achados.map(x => {
      const pos = x.texto.toLowerCase().indexOf(termo);
      const trecho = x.texto.slice(Math.max(0, pos - 70), pos + 110);
      return `<div class="aviso"><a href="#/ler/esgotamento/${x.i}"><strong>${x.s.title}</strong></a><p>…${trecho}…</p></div>`;
    }).join('') : '<p>Nada encontrado com esse termo.</p>';
  };
}

// ---- Amostra gratuita (capítulo 1) dentro da biblioteca ----
// Gate: o texto só é buscado/renderizado depois do cadastro aceito na função
// escuta-amostra-register (ou da liberação já feita neste aparelho, inclusive
// pela página do e-book, mesma origem). Sem cadastro, só o formulário aparece.
function amostraLiberada() { return localStorage.getItem('escuta-amostra-liberada') === '1'; }
async function amostra() {
  if (!amostraLiberada()) {
    app.innerHTML = `<section class="leitor"><span class="selo">Amostra gratuita · capítulo 1 completo</span>
 <h1>Esgotamento: o cansaço que não passa</h1>
 <p class="sub">Preencha nome e e-mail e toque em receber: o capítulo 1 abre <strong>aqui mesmo, na biblioteca</strong>, sem sair para outro site. O acesso também chega ao seu e-mail, como reserva.</p>
 <form class="form-amostra" id="form-amostra" novalidate>
 <label for="amostra-nome">Seu nome</label>
 <input id="amostra-nome" autocomplete="name" required maxlength="120">
 <label for="amostra-email">Seu melhor e-mail</label>
 <input id="amostra-email" type="email" autocomplete="email" required>
 <label class="consent"><input id="amostra-consentimento" type="checkbox" required>
 <span>Autorizo o envio da amostra e de comunicações sobre a série Escuta do Cotidiano. Posso cancelar quando quiser.</span></label>
 <p class="erro" id="amostra-erro" role="alert"></p>
 <button class="botao" type="submit" id="amostra-enviar">Receber amostra agora</button>
 </form>
 <div class="botoes"><a class="botao secundario" href="#/biblioteca">Voltar à biblioteca</a></div></section>`;
    const form = $('#form-amostra'), erro = $('#amostra-erro'), enviar = $('#amostra-enviar');
    form.onsubmit = async e => {
      e.preventDefault(); erro.textContent = '';
      const nome = $('#amostra-nome').value.trim();
      const email = $('#amostra-email').value.trim().toLowerCase();
      if (!nome) { erro.textContent = 'Informe seu nome para receber a amostra.'; return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { erro.textContent = 'Confira o e-mail: ele precisa estar completo.'; return; }
      if (!$('#amostra-consentimento').checked) { erro.textContent = 'Marque a autorização para liberarmos a amostra.'; return; }
      enviar.disabled = true; enviar.textContent = 'Liberando sua amostra…';
      try {
        const resp = await fetch(API + '/escuta-amostra-register', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name: nome, email, consent: true }),
        });
        const d = await resp.json().catch(() => ({}));
        if (!resp.ok || !d.ok) throw new Error(d.error || 'falha');
        localStorage.setItem('escuta-amostra-liberada', '1');
        if (d.pdf_url) localStorage.setItem('escuta-amostra-pdf', d.pdf_url);
        amostra();
      } catch (_) {
        enviar.disabled = false; enviar.textContent = 'Receber amostra agora';
        erro.textContent = 'Não foi possível liberar agora. Confira os dados e tente de novo em instantes.';
      }
    };
    window.scrollTo(0, 0);
    return;
  }
  app.innerHTML = '<p class="carregando">Abrindo o capítulo 1…</p>';
  let dados;
  try { dados = await (await fetch('data/amostra-cap1.json')).json(); }
  catch (_) {
    app.innerHTML = `<section class="leitor"><h1>Amostra gratuita</h1>
 <div class="aviso">Não foi possível abrir o capítulo agora. Confira a conexão e tente de novo.</div>
 <div class="botoes"><a class="botao" href="#/amostra">Tentar de novo</a>
 <a class="botao secundario" href="#/biblioteca">Biblioteca</a></div></section>`;
    return;
  }
  const pdf = localStorage.getItem('escuta-amostra-pdf');
  app.innerHTML = `<article class="leitor">
 <div class="leitura-topo">${barraSuperior(true)}
 ${barraAcessibilidade({ b64: 'audio/amostra-cap1-voz-a.b64.txt' }, 'o capítulo 1 da amostra')}</div>
 <span class="selo">Amostra gratuita · capítulo 1 completo</span>
 <h1>Esgotamento: o cansaço que não passa</h1>
 <p class="sub">${dados.chapter}</p>
 <div class="amostra-texto">${dados.html}</div>
 <div class="aviso"><h2>Gostou do começo?</h2>
 <p>O e-book completo tem 7 capítulos, reflexões e uma prática de 7 dias para mapear seus vazamentos.</p>
 <p><strong>R$ 10,32</strong> · 20% OFF no lançamento, de R$ 12,90, direto com o autor.</p>
 <div class="botoes"><a class="botao" href="${LINK_PUBLICO}">Comprar direto — R$ 10,32</a>
 ${pdf ? `<a class="botao secundario" href="${pdf}" download>Baixar o PDF da amostra</a>` : ''}
 <a class="botao secundario" href="#/biblioteca">Biblioteca</a></div></div>
 <div class="aviso"><strong>Nota de cuidado</strong>
 <p>Cansaço persistente também pode ter causas físicas e pede avaliação profissional. Em sofrimento intenso ou emergência: <b>SAMU 192</b> · <b>CVV 188</b> (24h, gratuito e sigiloso).</p></div>
 ${blocoContato('Livro e e-books')}
 </article>${menuInferior('ebooks')}`;
  ligarComuns(); ligarAcessibilidade();
  window.scrollTo(0, 0);
  setTimeout(mostrarConviteInstalarAmostra, 900);
}

function meusEbooks() {
  const liberado = acesso.estado === 'liberado' && livro;
  const emailSalvo = localStorage.getItem('escuta-email') || '';
  app.innerHTML = `<section class="leitor"><h1>Meus e-books</h1>
 ${liberado ? `<div class="aviso"><strong>Esgotamento — O cansaço que não passa</strong>
 <p>Liberado neste aparelho${emailSalvo ? ' · ' + emailSalvo : ''} · ${progressoLivro()}% lido</p>
 <div class="botoes"><a class="botao" href="#/ler/esgotamento/${estado.progresso ? estado.progresso.capitulo : 0}">Continuar leitura</a>
 <a class="botao secundario" href="#/sumario">Sumário</a>${botaoInstalar()}</div></div>
 ${localStorage.getItem('escuta-dono') === '1' ? `<div class="aviso"><h2>Perfil do dono</h2>
 <p>Acesso de administrador neste mesmo aplicativo. Esta área só aparece para você, depois da sua entrada.</p>
 <div class="botoes"><button class="botao" id="btn-painel-dono">Ver vendas e acessos</button></div>
 <div id="painel-dono"></div></div>` : ''}`
 : `<p class="sub">Informe o <strong>e-mail da compra</strong>. Enviamos um código de 6 dígitos para você entrar. Cada compra funciona em <strong>1 aparelho só</strong>.</p>
 <form class="form-amostra" id="form-login" novalidate>
 <label for="login-email">E-mail da compra</label>
 <input id="login-email" type="email" autocomplete="email" required value="${emailSalvo}">
 <div id="login-codigo-bloco" hidden>
 <label for="login-codigo">Código de 6 dígitos</label>
 <input id="login-codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000">
 </div>
 <p class="erro" id="login-erro" role="alert"></p>
 <button class="botao" type="submit" id="login-enviar">Receber código por e-mail</button>
 </form>
 <div class="botoes"><a class="botao secundario" href="#/codigo">Tenho o link de acesso</a>
 <a class="botao secundario" href="#/amostra">Ler amostra grátis</a></div>`}
 ${menuInferior('ebooks')}</section>`;
  ligarComuns(); atualizarBotoesInstalar(); window.scrollTo(0, 0);
  const btnPainel = $('#btn-painel-dono');
  if (btnPainel) {
    const chamarAdmin = async dados => {
      const resp = await fetch(API + '/escuta-login-code', { method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ access_token: tokenSalvo(),
          email: localStorage.getItem('escuta-email') || 'vasconcelos.gilton@gmail.com', ...dados }) });
      return { resp, d: await resp.json().catch(() => ({})) };
    };
    const carregarPainel = async () => {
      btnPainel.disabled = true; btnPainel.textContent = 'Carregando…';
      try {
        const { resp, d } = await chamarAdmin({ action: 'admin' });
        const pedidos = d.pedidos || [];
        const ehTeste = o => /@(example\.com|testuser\.com|123\.com\.br)$/i.test(o.email || '') || /^test_user_/i.test(o.email || '');
        // Só acessos aprovados de compra/cortesia (e o dono). Pendentes,
        // encerrados e testes não aparecem mais na lista.
        const acessos = pedidos.filter(o => o.status === 'approved' && !ehTeste(o));
        const vendas = acessos.filter(o => !o.dono && Number(o.valor || 0) > 0);
        const receita = vendas.reduce((t, o) => t + Number(o.valor || 0), 0);
        const amostra = d.amostra || [];
        const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
        const dataPt = o => o.data ? new Date(o.data).toLocaleDateString('pt-BR') : '';
        const card = o => `<div class="aviso"><p>${o.bloqueado ? '⛔' : '✓'} <strong>${esc(o.nome || o.email)}</strong>${o.dono ? ' (dono)' : ''}<br>
               ${o.nome ? esc(o.email) + '<br>' : ''}Esgotamento · ${Number(o.valor || 0) > 0 && !o.dono ? 'R$ ' + Number(o.valor).toFixed(2).replace('.', ',') : 'Cortesia'} · Aprovado${o.bloqueado ? ' · BLOQUEADO' : ''}${dataPt(o) ? ' · ' + dataPt(o) : ''} · limite de ${o.aparelhos} aparelho(s)</p>
               ${o.codigo ? `<div class="botoes"><button class="botao secundario" data-adm-ver-codigo="${o.id}">Ver código de acesso</button></div>
               <div id="codigo-${o.id}" hidden>
               <label>Código de acesso</label>
               <input readonly value="${esc(o.codigo)}" onclick="this.select()">
               <label>Link de acesso</label>
               <input readonly value="${esc(o.link)}" onclick="this.select()">
               </div>` : ''}
               ${o.dono ? '' : `<div class="botoes">
               <button class="botao secundario" data-adm-bloquear="${o.id}" data-bloquear="${o.bloqueado ? '0' : '1'}">${o.bloqueado ? 'Desbloquear' : 'Bloquear'}</button>
               <button class="botao secundario" data-adm-troca="${o.id}">Liberar troca de aparelho</button></div>
               <label>Aparelhos permitidos <input type="number" min="1" max="5" value="${o.aparelhos}" data-adm-limite="${o.id}"></label>
               <div class="botoes"><button class="botao secundario" data-adm-permissao="${o.id}">Salvar permissão</button></div>`}
               </div>`;
        const cardAmostra = a => `<div class="aviso"><p>📖 <strong>${esc(a.nome || a.email)}</strong><br>
               ${a.nome ? esc(a.email) + '<br>' : ''}Amostra grátis · capítulo 1${dataPt(a) ? ' · ' + dataPt(a) : ''}</p></div>`;
        $('#painel-dono').innerHTML = resp.ok && d.valid
          ? `<p><strong>${vendas.length}</strong> venda(s) aprovada(s) · <strong>R$ ${receita.toFixed(2).replace('.', ',')}</strong></p>
             <h3>Gerar código de acesso</h3>
             <label for="adm-email">E-mail de quem recebe</label>
             <input id="adm-email" type="email" autocomplete="off">
             <label for="adm-nome">Nome (opcional)</label>
             <input id="adm-nome" autocomplete="off">
             <label for="adm-aparelhos">Aparelhos permitidos</label>
             <input id="adm-aparelhos" type="number" min="1" max="5" value="1">
             <div class="botoes"><button class="botao" id="adm-gerar">Gerar código</button></div>
             <div id="adm-resultado"></div>
             <h3>Acessos aprovados (${acessos.length})</h3>
             ${acessos.length ? acessos.map(card).join('') : '<p>Nenhum acesso aprovado ainda.</p>'}
             <h3>E-mails da amostra (${amostra.length})</h3>
             ${d.amostra_erro ? '<p>Não foi possível carregar a lista da amostra agora.</p>'
               : amostra.length ? amostra.map(cardAmostra).join('')
               : '<p>Nenhum e-mail de amostra ainda. Se a lista não carregar, republique a função escuta-login-code atualizada.</p>'}`
          : '<p>Não foi possível carregar. Entre de novo com seu código.</p>';
        document.querySelectorAll('[data-adm-ver-codigo]').forEach(b => b.onclick = () => {
          const caixa = document.getElementById('codigo-' + b.dataset.admVerCodigo);
          if (caixa) { caixa.hidden = !caixa.hidden; b.textContent = caixa.hidden ? 'Ver código de acesso' : 'Ocultar código'; }
        });
        const gerar = $('#adm-gerar');
        if (gerar) gerar.onclick = async () => {
          const email = $('#adm-email').value.trim().toLowerCase();
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { toast('Informe um e-mail válido.'); return; }
          gerar.disabled = true; gerar.textContent = 'Gerando…';
          const { resp, d } = await chamarAdmin({ action: 'admin_generate', email,
            name: $('#adm-nome').value.trim(), device_limit: +$('#adm-aparelhos').value || 1 });
          if (resp.ok && d.valid) {
            await carregarPainel();
            const caixa = $('#adm-resultado');
            if (caixa) caixa.innerHTML = `<div class="aviso"><p><strong>Código gerado para ${esc(d.email)}</strong> · ${d.aparelhos} aparelho(s)</p>
               <label>Código de acesso</label>
               <input readonly value="${esc(d.codigo)}" onclick="this.select()">
               <label>Link de acesso (envie para a pessoa)</label>
               <input readonly value="${esc(d.link)}" onclick="this.select()">
               <p>A pessoa também pode entrar em Meus e-books com o código enviado ao e-mail dela. O acesso já entrou na lista abaixo.</p></div>`;
            toast('Código gerado.');
          } else {
            $('#adm-resultado').innerHTML = '<p>Não foi possível gerar. Se ainda não executou o SQL de correção no Supabase, execute e tente de novo.</p>';
            gerar.disabled = false; gerar.textContent = 'Gerar código';
          }
        };
        document.querySelectorAll('[data-adm-bloquear]').forEach(b => b.onclick = async () => {
          if (!confirm(b.dataset.bloquear === '1' ? 'Bloquear este acesso?' : 'Desbloquear este acesso?')) return;
          await chamarAdmin({ action: 'admin_block', order_id: b.dataset.admBloquear, block: b.dataset.bloquear === '1' });
          carregarPainel();
        });
        document.querySelectorAll('[data-adm-troca]').forEach(b => b.onclick = async () => {
          if (!confirm('Liberar a troca de aparelho? O aparelho atual perde o acesso.')) return;
          await chamarAdmin({ action: 'admin_reset_devices', order_id: b.dataset.admTroca });
          toast('Troca de aparelho liberada.');
        });
        document.querySelectorAll('[data-adm-permissao]').forEach(b => b.onclick = async () => {
          const campo = document.querySelector(`[data-adm-limite="${b.dataset.admPermissao}"]`);
          await chamarAdmin({ action: 'admin_permission', order_id: b.dataset.admPermissao, device_limit: +campo.value || 1 });
          toast('Permissão salva.'); carregarPainel();
        });
      } catch (_) { $('#painel-dono').innerHTML = '<p>Sem conexão agora. Tente de novo.</p>'; }
      btnPainel.disabled = false; btnPainel.textContent = 'Ver vendas e acessos';
    };
    btnPainel.onclick = carregarPainel;
  }
  const form = $('#form-login'); if (!form) return;
  let etapa = 'email';
  form.onsubmit = async e => {
    e.preventDefault();
    const email = $('#login-email').value.trim().toLowerCase();
    const erro = $('#login-erro'), enviar = $('#login-enviar');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { erro.textContent = 'Informe um e-mail válido.'; return; }
    erro.textContent = ''; enviar.disabled = true;
    try {
      if (etapa === 'email') {
        enviar.textContent = 'Enviando código…';
        const resp = await fetch(API + '/escuta-login-code', { method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'request', email }) });
        if (!resp.ok) throw new Error('http_' + resp.status);
        etapa = 'codigo';
        $('#login-codigo-bloco').hidden = false;
        $('#login-codigo').focus();
        enviar.textContent = 'Entrar e liberar meu e-book';
        toast('Se esse e-mail tiver compra, o código chega em instantes.');
      } else {
        const code = $('#login-codigo').value.trim();
        if (!/^\d{6}$/.test(code)) { erro.textContent = 'Digite o código de 6 dígitos.'; return; }
        enviar.textContent = 'Conferindo código…';
        const resp = await fetch(API + '/escuta-login-code', { method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'verify', email, code, device_id: deviceId() }) });
        const dados = await resp.json().catch(() => ({}));
        if (resp.ok && dados.valid && dados.ebooks && dados.ebooks.length) {
          localStorage.setItem('escuta-email', email); if (dados.dono) localStorage.setItem('escuta-dono', '1'); else localStorage.removeItem('escuta-dono');
          localStorage.setItem('escuta-access-token', dados.ebooks[0].access_token);
          acesso = { estado: 'verificando', mensagem: '' };
          app.innerHTML = '<p class="carregando">Liberando seu e-book…</p>';
          await validarAcesso();
          toast(acesso.estado === 'liberado' ? 'E-book liberado. Boa leitura!' : 'Código aceito. Confira seu acesso.');
          location.hash = '#/meus-ebooks'; rota(); return;
        }
        erro.textContent = dados.error === 'device_limit'
          ? 'Este e-book já está liberado em outro aparelho. Cada compra funciona em 1 aparelho só.'
          : dados.error === 'code_expired'
          ? 'Código vencido ou já usado. Peça um novo.'
          : 'Código não confere. Confira os 6 dígitos e tente de novo.';
        if (dados.error === 'code_expired') { etapa = 'email'; $('#login-codigo-bloco').hidden = true; enviar.textContent = 'Receber código por e-mail'; }
      }
    } catch (_) {
      erro.textContent = 'Não foi possível agora. Confira a conexão e tente de novo.';
    } finally { enviar.disabled = false; }
  };
}
function codigo() {
  app.innerHTML = `<section class="leitor"><h1>Abrir meu e-book</h1>
 <div class="aviso">Cole o <strong>link de acesso</strong> enviado ao e-mail da compra, ou só o código dele.
 Cada compra funciona em 1 aparelho só.</div>
 <label for="cod">Link ou código de acesso</label>
 <input id="cod" placeholder="Cole aqui o link recebido por e-mail" autocomplete="off">
 <div class="botoes"><button class="botao" id="abrir">Liberar meu e-book</button>
 <a class="botao secundario" href="#/ajuda">Recuperar acesso</a></div></section>`;
  $('#abrir').onclick = async () => {
    let valor = $('#cod').value.trim();
    const m = valor.match(/[?&]access=([^&\s]+)/);
    if (m) valor = decodeURIComponent(m[1]);
    if (valor.length < 32) { toast('Código incompleto. Confira o link do e-mail.'); return; }
    localStorage.setItem('escuta-access-token', valor);
    acesso = { estado: 'verificando', mensagem: '' };
    app.innerHTML = '<p class="carregando">Confirmando seu acesso…</p>';
    await validarAcesso();
    if (acesso.estado === 'liberado') toast('E-book liberado. Boa leitura!');
    location.hash = '#/biblioteca';
    rota();
  };
}
function ajuda() {
  app.innerHTML = `<section class="leitor"><h1>Ajuda</h1>
 <div class="aviso"><h2>Instalar no celular</h2><p>Toque em Instalar. Se o aparelho não mostrar a opção, use o menu do navegador: “Instalar aplicativo” ou “Adicionar à tela inicial”. Depois de abrir uma vez com internet, a leitura funciona também sem conexão.</p>${botaoInstalar()}</div>
 <div class="aviso"><h2>Recuperar acesso</h2><p>Use o link enviado ao e-mail da compra. Se não encontrar, confira spam/lixo eletrônico. Cada compra funciona em 1 aparelho só. Se trocou de aparelho, peça ajuda pelo formulário de contato informando o e-mail da compra.</p><a class="botao secundario" href="#/meus-ebooks">Meus e-books</a></div>
 <div class="aviso"><h2>Leitura</h2><p>A−/A+ ajusta a letra; o botão ◐ troca tema claro/escuro; Marcador guarda o capítulo; o progresso fica salvo neste aparelho.</p></div>
 <div class="botoes"><button class="botao secundario" data-share>Compartilhar amostra</button><a class="botao secundario" href="#/biblioteca">Biblioteca</a></div></section>`;
  ligarComuns();
}
function final() {
  app.innerHTML = `<section class="leitor hero"><span class="selo">Fim da leitura</span><h1>Continue a escuta</h1>
 <p class="sub">Outros volumes da série ficarão disponíveis nesta biblioteca, no mesmo formato de leitura.</p>
 <div class="botoes" style="justify-content:center"><a class="botao" href="#/biblioteca">Biblioteca Escuta do Cotidiano</a>
 <a class="botao secundario" href="#/livros">Livros</a>
 <button class="botao secundario" data-share>Compartilhar amostra</button></div></section>`;
  ligarComuns();
}
function rota() {
  const slugUrl = new URLSearchParams(location.search).get('artigo');
  const h = location.hash || (slugUrl ? '#/artigo/' + slugUrl : '#/biblioteca'); $('#progresso span').style.width = '0';
  if (h.startsWith('#/artigo/')) telaArtigo(h.split('/')[2]);
  else if (h === '#/artigos') telaArtigos();
  else if (h === '#/ebooks') telaEbooks();
  else if (h === '#/livros') telaLivros();
  else if (h.startsWith('#/ler/')) leitor(h.split('/')[3]);
  else if (h === '#/sumario') sumario();
  else if (h === '#/buscar') buscar();
  else if (h.startsWith('#/contato')) telaContato();
  else if (h === '#/amostra') amostra();
  else if (h === '#/meus-ebooks' || h === '#/admin') meusEbooks();
  else if (h === '#/codigo') codigo();
  else if (h === '#/ajuda') ajuda();
  else if (h === '#/final') final();
  else biblioteca();
}
window.addEventListener('hashchange', rota);
window.addEventListener('scroll', () => {
  const max = document.body.scrollHeight - innerHeight;
  $('#progresso span').style.width = (max > 0 ? Math.min(100, scrollY / max * 100) : 0) + '%';
  const m = location.hash.match(/#\/ler\/esgotamento\/(\d+)/);
  if (m) { clearTimeout(window._prog); window._prog = setTimeout(() => { estado.progresso = { capitulo: +m[1], scroll: scrollY }; salvar(); }, 250); }
});
guardarTokenDaUrl();
// Deep link compartilhado ?artigo=slug: abre direto no artigo certo.
(function abrirArtigoDaUrl() {
  const slug = new URLSearchParams(location.search).get('artigo');
  if (slug && /^[a-z0-9-]+$/i.test(slug) && !location.hash.startsWith('#/artigo/')) {
    history.replaceState(null, '', location.pathname + '#/artigo/' + encodeURIComponent(slug));
  }
})();
if (tokenSalvo()) {
  app.innerHTML = '<p class="carregando">Confirmando seu acesso…</p>';
  validarAcesso().then(rota);
} else {
  acesso = { estado: 'bloqueado', mensagem: '' };
  rota();
}
