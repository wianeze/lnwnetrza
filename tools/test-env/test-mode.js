// Tryb testowy GitHub Pages — dołączany WYŁĄCZNIE do artefaktu testowego (_site/).
// Formularz zachowuje wygląd i walidację przeglądarki (pola wymagane, e-mail),
// ale nie wysyła żadnych danych. Zamiast wysyłki pokazuje komunikat w #formNote.
(() => {
  'use strict';
  const form = document.getElementById('contactForm');
  const note = document.getElementById('formNote');
  if(!form) return;

  form.addEventListener('submit', event => {
    event.preventDefault();
    event.stopImmediatePropagation();
    if(note){
      note.textContent = 'Wersja testowa: formularz nie wysyła wiadomości. Na stronie produkcyjnej zapytanie trafiłoby do pracowni.';
      note.classList.remove('form-note--error');
      note.classList.add('form-note--success');
    }
  }, true);
})();
