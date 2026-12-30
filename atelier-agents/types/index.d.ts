/** Ce que fait un agent en ce moment, vu par ses appels d'outils. */
export type Activity = {
  /** Outil en cours ou dernier outil lancé (Edit, Bash…). */
  tool: string
  /** Fichier, commande ou motif concerné, raccourci. */
  detail: string
  /** Vrai quand l'appel attend la permission de la personne. */
  isAsking: boolean
  /** Nombre d'appels d'outils depuis le début. */
  calls: number
  /** Lignes ajoutées par ses modifications de fichiers. */
  added: number
  /** Lignes retirées par ses modifications de fichiers. */
  removed: number
}

/** Un agent tel que le tableau l'affiche. */
export type Card = {
  id: string
  /** Surnom stable donné à l'apparition de l'agent. */
  nick: string
  /** Rang d'apparition, pour la couleur de la mascotte. */
  rank: number
  description: string
  type: string
  status: string
  label: string
  startTime: number
  tokenCount: number
  /** Colonne où la carte se trouve. */
  column: 'file' | 'travail' | 'accord' | 'fini'
  /** Moment où la carte a changé de colonne, pour la faire briller. */
  movedAt: number
  /** Moment où l'agent a fini, pour classer la colonne Terminé. */
  endedAt?: number
}

/** Où en est la conversation principale (la carte « Claude principal »). */
export type MainTurn = {
  /** idle : aucun tour encore ; busy : un tour en cours ; done / failed / killed : le dernier tour a fini ainsi. */
  status: 'idle' | 'busy' | 'done' | 'failed' | 'killed'
  /** Ta dernière demande, raccourcie. */
  prompt: string
  /** Début du tour en cours ou du dernier. */
  startedAt: number
  /** Fin du dernier tour. */
  endedAt?: number
  /** Jetons du dernier tour terminé. */
  tokens: number
}

declare module 'claude-code' {
  interface PluginState {
    'atelier-agents': {
      activity: Shaped<Record<string, Activity>>
      cards: Shaped<Card[]>
      tick: Shaped<number>
      main: Shaped<MainTurn>
    }
  }
}
