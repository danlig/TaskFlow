import React from 'react';
import { Keyboard, Sparkles, Terminal, X } from 'lucide-react';
import { BottomSheet } from './BottomSheet';

interface ShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface ShortcutItem {
  keys: string[];
  description: string;
}

interface ShortcutSection {
  title: string;
  icon: React.ReactNode;
  items: ShortcutItem[];
}

const SHORTCUT_SECTIONS: ShortcutSection[] = [
  {
    title: 'Navigazione e Azioni Rapide',
    icon: <Keyboard className="h-4 w-4 text-[#DC4C3E]" />,
    items: [
      { keys: ['Q'], description: 'Aggiunta rapida attività' },
      { keys: ['Ctrl / ⌘', 'K'], description: 'Cerca attività, progetti ed etichette' },
      { keys: ['Ctrl / ⌘', 'P'], description: 'Cambia vista / modalità e Pomodoro' },
      { keys: ['?'], description: 'Apri questa guida alle scorciatoie' },
      { keys: ['Esc'], description: 'Chiudi modale, menu o selezione' },
    ],
  },
  {
    title: 'Autocomplete durante la scrittura',
    icon: <Terminal className="h-4 w-4 text-[#246FE0]" />,
    items: [
      { keys: ['#'], description: 'Scegli progetto (es. #Lavoro)' },
      { keys: ['@'], description: 'Assegna a persona (@username) o aggiungi etichetta' },
      { keys: ['!'], description: 'Imposta priorità (p1 Urgente … p4 Bassa)' },
      { keys: ['/'], description: 'Inserisci data rapida o ricorrenza (oggi, domani, ogni…)' },
      { keys: ['↑', '↓'], description: 'Naviga tra i suggerimenti' },
      { keys: ['Invio / Tab'], description: 'Conferma il suggerimento selezionato' },
      { keys: ['Ctrl / ⌘', 'Invio'], description: 'Salva rapidamente l’attività' },
    ],
  },
  {
    title: 'Linguaggio Naturale (NLP Italiano)',
    icon: <Sparkles className="h-4 w-4 text-[#058527]" />,
    items: [
      { keys: ['oggi', 'domani', 'dopodomani'], description: 'Scadenza relativa' },
      { keys: ['lunedì', '15 dicembre', '12/12'], description: 'Giorno della settimana o data specifica' },
      { keys: ['alle 14:30', 'ore 9'], description: 'Orario della scadenza' },
      { keys: ['ogni giorno', 'ogni lunedì'], description: 'Attività ricorrente' },
      { keys: ['p1', 'p2', 'p3', 'p4'], description: 'Livello di priorità nel testo' },
    ],
  },
];

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      maxWidthClass="md:max-w-xl"
      desktopAlign="center"
      panelClassName="p-0"
    >
      <div className="flex max-h-[82vh] flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#EEEEEE] px-5 py-3.5 dark:border-[#333333]">
          <div className="flex items-center gap-2">
            <Keyboard className="h-4.5 w-4.5 text-[#DC4C3E]" />
            <h2 className="text-sm font-semibold text-[#202020] dark:text-[#EDEDED]">
              Guida scorciatoie e comandi rapidi
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-[#777777] hover:bg-[#F2F2F2] dark:hover:bg-[#333333]"
            aria-label="Chiudi guida"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 overflow-y-auto px-5 py-4">
          {SHORTCUT_SECTIONS.map((section) => (
            <div key={section.title}>
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold tracking-wide text-[#666666] uppercase dark:text-[#AAAAAA]">
                {section.icon}
                <span>{section.title}</span>
              </div>
              <div className="divide-y divide-[#F2F2F2] rounded-xl border border-[#EAEAEA] bg-[#FCFAF8] dark:divide-[#2E2E2E] dark:border-[#353535] dark:bg-[#1E1E1E]">
                {section.items.map((item, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs"
                  >
                    <span className="text-[#333333] dark:text-[#DDDDDD]">{item.description}</span>
                    <span className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                      {item.keys.map((k, ki) => (
                        <React.Fragment key={ki}>
                          {ki > 0 && section.title === 'Navigazione e Azioni Rapide' && k !== '↓' && (
                            <span className="text-[10px] text-[#999999]">+</span>
                          )}
                          <kbd className="rounded-md border border-[#DCDCDC] bg-white px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#333333] shadow-2xs dark:border-[#444444] dark:bg-[#2A2A2A] dark:text-[#EDEDED]">
                            {k}
                          </kbd>
                        </React.Fragment>
                      ))}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between border-t border-[#EEEEEE] bg-[#FAFAFA] px-5 py-2.5 text-[11px] text-[#777777] dark:border-[#333333] dark:bg-[#222222] dark:text-[#999999]">
          <span>Premi ? in qualsiasi momento per aprire questa guida</span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md bg-[#DC4C3E] px-3 py-1 font-medium text-white hover:bg-[#C53727]"
          >
            Chiudi
          </button>
        </div>
      </div>
    </BottomSheet>
  );
};
