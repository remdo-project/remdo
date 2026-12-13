(() => {
  const field = document.getElementById('created-token');
  const button = document.getElementById('copy-token');
  const help = document.getElementById('token-help');
  const result = document.getElementById('token-result');
  button.hidden = false;
  button.addEventListener('click', async () => {
    if (button.getAttribute('aria-busy') === 'true') return;
    button.setAttribute('aria-busy', 'true');
    try {
      await navigator.clipboard.writeText(field.value);
      button.textContent = '✓ Copied';
      button.setAttribute('aria-label', 'Copied');
      button.dataset.copied = 'true';
      help.className = 'remdo-copy-help';
      help.textContent = 'RemDo shows this token only once.';
      result.textContent = 'Copied to clipboard.';
    } catch {
      field.focus();
      field.select();
      button.textContent = 'Copy';
      button.removeAttribute('aria-label');
      delete button.dataset.copied;
      help.className = 'remdo-copy-warning';
      help.textContent = '⚠ Use your device’s Copy command. RemDo shows this token only once.';
      result.textContent = 'Use your device’s Copy command before leaving.';
    } finally {
      button.removeAttribute('aria-busy');
    }
  });
})();
