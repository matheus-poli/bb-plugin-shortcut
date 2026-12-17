// UI text in English, with Portuguese for a pt browser.
//
// Keys are the English text, so a missing translation still reads well.
// `{name}` placeholders take values from the second argument.

export const PT: Record<string, string> = {
  "Mine": "Minhas",
  "Team": "Time",
  "Search": "Busca",
  "List": "Lista",
  "Board": "Quadro",
  "Refresh": "Atualizar",
  "Search stories": "Buscar story",
  "sc-12345, a link, or a Shortcut search (e.g. label:\"backend\" !is:done)":
    "sc-12345, link ou busca do Shortcut (ex.: label:\"backend\" !is:done)",
  "Filter this list": "Filtrar nesta lista",
  "Filter": "Filtrar",
  "No owner": "Sem dono",
  "{count} stories": "{count} stories",
  "{shown} of {count}": "{shown} de {count}",
  "You are not on any Shortcut team.": "Você não está em nenhum time do Shortcut.",
  "Type a story number, a link, or a Shortcut search.":
    "Digite um número de story, um link ou uma busca do Shortcut.",
  "Loading stories…": "Carregando stories…",
  "No stories here.": "Nenhuma story aqui.",
  "Select": "Selecionar",
  "Selected stories": "Stories selecionadas",
  "Pick the stories to implement together": "Toque nas stories para implementar juntas",
  "{count} selected": "{count} selecionadas",
  "{count} selected, at most {max}": "{count} selecionadas, no máximo {max}",
  "Cancel": "Cancelar",
  "Implement together": "Implementar juntas",
  "Implement {count} stories in one thread": "Implementar {count} stories na mesma thread",
  "One at a time, in this order, each with its own branches and merge requests.":
    "Uma de cada vez, nesta ordem, cada uma com suas branches e seus MRs.",
  "Take sc-{id} out": "Tirar sc-{id}",
  "Pull them all now: own them and move to started": "Puxar todas agora: virar dono e mover para o início",
  "Take them to production": "Levar todas até produção",
  "Copy": "Copiar",
  "Pull: own it and move to {state}": "Puxar: virar dono e mover para {state}",
  "Become an owner": "Entrar como dono",
  "The thread started, but the story did not change in Shortcut: {error}":
    "A thread começou, mas a story não mudou no Shortcut: {error}",
  "Implement with an agent": "Implementar com agente",
  "Starts a thread with the story, in the repositories below.":
    "Abre uma thread com a story, nos repositórios abaixo.",
  "How far to go": "Até onde ir",
  "All the way to production": "Até produção",
  "Review, merge and deploy too, following your steps in the settings.":
    "Faz também review, merge e deploy, pelo roteiro das configurações.",
  "Only the code": "Só o código",
  "Stops before anything leaves the machine.": "Para antes de enviar qualquer coisa.",
  "Add a repository…": "Adicionar repositório…",
  "Add a repository": "Adicionar repositório",
  "Starting…": "Começando…",
  "Take it to production": "Levar até produção",
  "Implement in {count} repositories": "Implementar em {count} repositórios",
  "Implement": "Implementar",
  "Threads": "Threads",
  "Write a comment (Markdown)…": "Escreva um comentário (Markdown)…",
  "Sending…": "Enviando…",
  "Comment": "Comentar",
  "Loading sc-{id}…": "Carregando sc-{id}…",
  "State": "Estado",
  "Owners": "Donos",
  "Leave": "Sair",
  "Assign me": "Me atribuir",
  "Priority": "Prioridade",
  "Priority: {name}": "Prioridade: {name}",
  "No priority": "Sem prioridade",
  "Type": "Tipo",
  "Estimate": "Estimativa",
  "Epic": "Épico",
  "Deadline": "Prazo",
  "Labels": "Labels",
  "Branch": "Branch",
  "Merge requests and branches": "Merge requests e branches",
  "Back": "Voltar",
  "Blocked": "Bloqueada",
  "No description.": "Sem descrição.",
  "Tasks": "Tarefas",
  "Comments": "Comentários",
  "Someone": "Alguém",
  "Create a token in Shortcut › Settings › API Tokens and save it in this plugin's settings, or run":
    "Gere um token em Shortcut › Settings › API Tokens e salve nas configurações deste plugin, ou rode",
  "Connecting to Shortcut…": "Conectando ao Shortcut…",
  "Loading…": "Carregando…",
  "This thread has no story: Implement did not start it, and its branch and title name no sc-123.":
    "Esta thread não tem story: não foi criada pelo Implementar, e a branch e o título não têm sc-123.",
  "Open in the Shortcut page": "Abrir na página do Shortcut",
};

/** Fills `{name}` placeholders, with the Portuguese text when `portuguese`. */
export function translate(
  portuguese: boolean,
  text: string,
  values: Record<string, string | number> = {},
): string {
  const template = portuguese ? (PT[text] ?? text) : text;
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match,
  );
}

const browserIsPortuguese =
  typeof navigator !== "undefined" && navigator.language.toLowerCase().startsWith("pt");

export function t(text: string, values: Record<string, string | number> = {}): string {
  return translate(browserIsPortuguese, text, values);
}
