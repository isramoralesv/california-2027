// Pregunta de confirmación con el estilo de la app (en lugar de la alerta del navegador).
// Uso: if (await confirmar({ titulo, texto, boton: 'Quitar', peligro: true })) …
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function confirmar({ titulo, texto = '', boton = 'Aceptar', cancelar = 'Cancelar', peligro = false }) {
  return new Promise((resolver) => {
    const antes = document.activeElement;
    const capa = document.createElement('div');
    capa.className = 'capa-confirmar';
    capa.innerHTML = `
      <div class="caja-confirmar" role="alertdialog" aria-modal="true" aria-labelledby="confirmar-titulo" aria-describedby="confirmar-texto">
        <h2 id="confirmar-titulo">${esc(titulo)}</h2>
        <p id="confirmar-texto">${esc(texto)}</p>
        <div class="botones-confirmar">
          <button type="button" data-r="no">${esc(cancelar)}</button>
          <button type="button" data-r="si" class="${peligro ? 'peligro' : ''}">${esc(boton)}</button>
        </div>
      </div>`;
    const cerrar = (valor) => {
      document.removeEventListener('keydown', tecla, true);
      capa.parentNode.removeChild(capa);
      if (antes && antes.focus) antes.focus();
      resolver(valor);
    };
    const tecla = (e) => { if (e.key === 'Escape') { e.stopPropagation(); cerrar(false); } };
    capa.addEventListener('click', (e) => {
      const b = e.target.closest('[data-r]');
      if (b) cerrar(b.dataset.r === 'si');
      else if (e.target === capa) cerrar(false);
    });
    document.addEventListener('keydown', tecla, true);
    document.body.append(capa);
    capa.querySelector('[data-r="no"]').focus(); // lo seguro queda enfocado
  });
}
