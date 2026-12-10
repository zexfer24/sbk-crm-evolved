export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      acceso_claves_cambiadas: {
        Row: {
          agent_id: string
          cambiada_en: string
        }
        Insert: {
          agent_id: string
          cambiada_en: string
        }
        Update: {
          agent_id?: string
          cambiada_en?: string
        }
        Relationships: [
          {
            foreignKeyName: "acceso_claves_cambiadas_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: true
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      acceso_config: {
        Row: {
          // T1 (2/12/2026, migración 20261202010000): acceso por equipo. RLS activa SIN políticas;
          // solo service_role la toca directo, el resto pasa por las RPC acceso_* / vincular_equipo.
          cambiado_en: string
          cambiado_por: string | null
          exigir: boolean
          id: number
          inactividad_desde: string
          inactividad_minutos: number
        }
        Insert: {
          cambiado_en?: string
          cambiado_por?: string | null
          exigir?: boolean
          id: number
          inactividad_desde?: string
          inactividad_minutos?: number
        }
        Update: {
          cambiado_en?: string
          cambiado_por?: string | null
          exigir?: boolean
          id?: number
          inactividad_desde?: string
          inactividad_minutos?: number
        }
        Relationships: [
          {
            foreignKeyName: "acceso_config_cambiado_por_fkey"
            columns: ["cambiado_por"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      acceso_cuentas_bloqueadas: {
        Row: {
          agent_id: string
          bloqueada_en: string
          bloqueada_por: string | null
        }
        Insert: {
          agent_id: string
          bloqueada_en?: string
          bloqueada_por?: string | null
        }
        Update: {
          agent_id?: string
          bloqueada_en?: string
          bloqueada_por?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "acceso_cuentas_bloqueadas_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: true
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "acceso_cuentas_bloqueadas_bloqueada_por_fkey"
            columns: ["bloqueada_por"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      acceso_equipos: {
        Row: {
          aprobado_en: string | null
          aprobado_por: string | null
          codigo: string
          creado_en: string
          estado: string
          huella: string
          id: string
          llave_publica: Json
          navegador: string | null
          nombre: string | null
          pedido_por: string | null
          revocado_en: string | null
          sistema: string | null
          tipo: string
          ultima_ip: string | null
          ultimo_agente: string | null
          visto_en: string | null
        }
        Insert: {
          aprobado_en?: string | null
          aprobado_por?: string | null
          codigo: string
          creado_en?: string
          estado?: string
          huella: string
          id?: string
          llave_publica: Json
          navegador?: string | null
          nombre?: string | null
          pedido_por?: string | null
          revocado_en?: string | null
          sistema?: string | null
          tipo?: string
          ultima_ip?: string | null
          ultimo_agente?: string | null
          visto_en?: string | null
        }
        Update: {
          aprobado_en?: string | null
          aprobado_por?: string | null
          codigo?: string
          creado_en?: string
          estado?: string
          huella?: string
          id?: string
          llave_publica?: Json
          navegador?: string | null
          nombre?: string | null
          pedido_por?: string | null
          revocado_en?: string | null
          sistema?: string | null
          tipo?: string
          ultima_ip?: string | null
          ultimo_agente?: string | null
          visto_en?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "acceso_equipos_pedido_por_fkey"
            columns: ["pedido_por"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "acceso_equipos_aprobado_por_fkey"
            columns: ["aprobado_por"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "acceso_equipos_ultimo_agente_fkey"
            columns: ["ultimo_agente"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      acceso_eventos: {
        Row: {
          // Sin llaves foráneas a propósito: el historial sobrevive al borrado de la cuenta o el equipo.
          accion: string
          actor: string | null
          agent_id: string | null
          detalle: Json
          en: string
          equipo_id: string | null
          id: number
        }
        Insert: {
          accion: string
          actor?: string | null
          agent_id?: string | null
          detalle?: Json
          en?: string
          equipo_id?: string | null
          id?: number
        }
        Update: {
          accion?: string
          actor?: string | null
          agent_id?: string | null
          detalle?: Json
          en?: string
          equipo_id?: string | null
          id?: number
        }
        Relationships: []
      }
      acceso_inactividad_sesiones: {
        Row: {
          session_id: string
          ultima_actividad_en: string
          vencida_en: string | null
        }
        Insert: {
          session_id: string
          ultima_actividad_en: string
          vencida_en?: string | null
        }
        Update: {
          session_id?: string
          ultima_actividad_en?: string
          vencida_en?: string | null
        }
        Relationships: []
      }
      acceso_permisos_clave: {
        Row: {
          agent_id: string
          vence_en: string
        }
        Insert: {
          agent_id: string
          vence_en: string
        }
        Update: {
          agent_id?: string
          vence_en?: string
        }
        Relationships: [
          {
            foreignKeyName: "acceso_permisos_clave_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: true
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      acceso_sesiones: {
        Row: {
          agent_id: string
          equipo_id: string
          session_id: string
          valido_hasta: string
        }
        Insert: {
          agent_id: string
          equipo_id: string
          session_id: string
          valido_hasta: string
        }
        Update: {
          agent_id?: string
          equipo_id?: string
          session_id?: string
          valido_hasta?: string
        }
        Relationships: [
          {
            foreignKeyName: "acceso_sesiones_equipo_id_fkey"
            columns: ["equipo_id"]
            isOneToOne: false
            referencedRelation: "acceso_equipos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "acceso_sesiones_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_settings: {
        Row: {
          ai_globally_enabled: boolean
          business_hours: Json
          // T2 (16/11/2026, migración 20261116030000): configuración de Seba v2.
          // `seba_v2_modo` nace 'apagado' y nadie lo lee hasta la entrega 3.
          cashea_datos_text: string
          cashea_minimo_usd: number
          cashea_seis_cuotas_desde_usd: number
          daily_spend_cap_usd: number | null
          // T10a (29/9/2026, migración 20260929020000): interruptor de la demora
          // del asesor. Nace apagado; `demora_activa_desde` es el corte del backlog.
          demora_activa: boolean
          demora_activa_desde: string | null
          // T4 de «Seba v2 entrena 48 h en la sombra» (29/11/2026, migración
          // 20261129010000): cuándo empezó el entrenamiento y sus reinicios.
          entrenamiento_inicio: string | null
          entrenamiento_reinicios: string[]
          id: boolean
          seba_v2_modo: string
          shadow_daily_cap_usd: number
          shadow_sample_pct: number
          updated_at: string
          updated_by: string | null
          welcome_followups: string[]
          welcome_text: string
        }
        Insert: {
          ai_globally_enabled?: boolean
          business_hours?: Json
          cashea_datos_text?: string
          cashea_minimo_usd?: number
          cashea_seis_cuotas_desde_usd?: number
          daily_spend_cap_usd?: number | null
          demora_activa?: boolean
          demora_activa_desde?: string | null
          entrenamiento_inicio?: string | null
          entrenamiento_reinicios?: string[]
          id?: boolean
          seba_v2_modo?: string
          shadow_daily_cap_usd?: number
          shadow_sample_pct?: number
          updated_at?: string
          updated_by?: string | null
          welcome_followups?: string[]
          welcome_text?: string
        }
        Update: {
          ai_globally_enabled?: boolean
          business_hours?: Json
          cashea_datos_text?: string
          cashea_minimo_usd?: number
          cashea_seis_cuotas_desde_usd?: number
          daily_spend_cap_usd?: number | null
          demora_activa?: boolean
          demora_activa_desde?: string | null
          entrenamiento_inicio?: string | null
          entrenamiento_reinicios?: string[]
          id?: boolean
          seba_v2_modo?: string
          shadow_daily_cap_usd?: number
          shadow_sample_pct?: number
          updated_at?: string
          updated_by?: string | null
          welcome_followups?: string[]
          welcome_text?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_settings_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      // S1, entrega 3 del rework de Seba (17/11/2026, migración 20261117010000):
      // borradores de Seba v2 en sombra/copiloto. Escribe solo service_role.
      agent_shadow_drafts: {
        Row: {
          area: string | null
          cached_input_tokens: number
          contexto: Json
          conversation_id: string
          created_at: string
          duration_ms: number | null
          escalaria: boolean
          estado_antes: Json | null
          estado_despues: Json | null
          guardas: Json
          herramientas: Json
          id: string
          input_tokens: number
          llamadas: Json
          mensajes: Json
          model: string | null
          modo: string
          motivo: string | null
          nota: string | null
          output_tokens: number
          productos: string[]
          rafaga: Json
          reasoning_tokens: number
          sugerencia_estado: string | null
          sugerencia_resuelta_at: string | null
          sugerencia_resuelta_por: string | null
          trigger_message_id: string | null
        }
        Insert: {
          area?: string | null
          cached_input_tokens?: number
          contexto: Json
          conversation_id: string
          created_at?: string
          duration_ms?: number | null
          escalaria?: boolean
          estado_antes?: Json | null
          estado_despues?: Json | null
          guardas?: Json
          herramientas?: Json
          id?: string
          input_tokens?: number
          llamadas?: Json
          mensajes: Json
          model?: string | null
          modo: string
          motivo?: string | null
          nota?: string | null
          output_tokens?: number
          productos?: string[]
          rafaga: Json
          reasoning_tokens?: number
          sugerencia_estado?: string | null
          sugerencia_resuelta_at?: string | null
          sugerencia_resuelta_por?: string | null
          trigger_message_id?: string | null
        }
        Update: {
          area?: string | null
          cached_input_tokens?: number
          contexto?: Json
          conversation_id?: string
          created_at?: string
          duration_ms?: number | null
          escalaria?: boolean
          estado_antes?: Json | null
          estado_despues?: Json | null
          guardas?: Json
          herramientas?: Json
          id?: string
          input_tokens?: number
          llamadas?: Json
          mensajes?: Json
          model?: string | null
          modo?: string
          motivo?: string | null
          nota?: string | null
          output_tokens?: number
          productos?: string[]
          rafaga?: Json
          reasoning_tokens?: number
          sugerencia_estado?: string | null
          sugerencia_resuelta_at?: string | null
          sugerencia_resuelta_por?: string | null
          trigger_message_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "agent_shadow_drafts_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_shadow_drafts_sugerencia_resuelta_por_fkey"
            columns: ["sugerencia_resuelta_por"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_shadow_drafts_trigger_message_id_fkey"
            columns: ["trigger_message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_suggestions: {
        Row: {
          agent_id: string
          content: string
          created_at: string
          id: string
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
        }
        Insert: {
          agent_id: string
          content: string
          created_at?: string
          id?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
        }
        Update: {
          agent_id?: string
          content?: string
          created_at?: string
          id?: string
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_suggestions_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_suggestions_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_tools: {
        Row: {
          description: string
          is_enabled: boolean
          key: string
          name: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          description: string
          is_enabled?: boolean
          key: string
          name: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          description?: string
          is_enabled?: boolean
          key?: string
          name?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "agent_tools_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_turn_queue: {
        Row: {
          attempts: number
          conversation_id: string
          enqueued_at: string
          last_error: string | null
          process_after: string
          rerun_requested: boolean
          started_at: string | null
          status: string
        }
        Insert: {
          attempts?: number
          conversation_id: string
          enqueued_at?: string
          last_error?: string | null
          process_after?: string
          rerun_requested?: boolean
          started_at?: string | null
          status?: string
        }
        Update: {
          attempts?: number
          conversation_id?: string
          enqueued_at?: string
          last_error?: string | null
          process_after?: string
          rerun_requested?: boolean
          started_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_turn_queue_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: true
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      // T3, plan "Nada se pierde en un corte ni en un deploy" (21/9/2026,
      // migración 20260921040000): una fila por cada llamada al proveedor
      // dentro de un turno (escenario/clasificar/redactar/identidad).
      // Insertada alfabéticamente entre `agent_turn_queue` y `agent_turns` --
      // el generador de tipos no corre en este repo, mismo criterio que
      // `ai_lessons`/`catalog_links` más abajo.
      agent_turn_calls: {
        Row: {
          cached_input_tokens: number
          conversation_id: string
          created_at: string
          duration_ms: number
          finish_reason: string | null
          id: string
          input_tokens: number
          max_output_tokens: number | null
          // S1 (17/11/2026, migración 20261117010000): qué modelo atendió la llamada.
          model: string | null
          output_tokens: number
          phase: string
          reasoning_tokens: number | null
          sequence: number
          tool_choice: string | null
          turn_id: string
        }
        Insert: {
          cached_input_tokens?: number
          conversation_id: string
          created_at?: string
          duration_ms: number
          finish_reason?: string | null
          id?: string
          input_tokens?: number
          max_output_tokens?: number | null
          model?: string | null
          output_tokens?: number
          phase: string
          reasoning_tokens?: number | null
          sequence: number
          tool_choice?: string | null
          turn_id: string
        }
        Update: {
          cached_input_tokens?: number
          conversation_id?: string
          created_at?: string
          duration_ms?: number
          finish_reason?: string | null
          id?: string
          input_tokens?: number
          max_output_tokens?: number | null
          model?: string | null
          output_tokens?: number
          phase?: string
          reasoning_tokens?: number | null
          sequence?: number
          tool_choice?: string | null
          turn_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_turn_calls_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_turn_calls_turn_id_fkey"
            columns: ["turn_id"]
            isOneToOne: false
            referencedRelation: "agent_turns"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_turns: {
        Row: {
          action: string
          // S1, entrega 3 del rework de Seba (17/11/2026, migración
          // 20261117010000): qué agente atendió el turno EN VIVO ('v1' por
          // defecto, también lo anterior; 'v2'). Los turnos en sombra no escriben
          // en esta tabla: viven en `agent_shadow_drafts`. Mismo estilo que
          // `reasoning_tokens` (not null default), sin `| null` en Row.
          agent_version: string
          cached_input_tokens: number | null
          // T6, plan "Seba encuentra, no insiste, y el mostrador no deja a nadie
          // esperando" (28/9/2026, migración 20260928040000): arreglo de
          // `ConsultaCatalogo` (tools.ts), una por búsqueda al catálogo. `null` =
          // el turno no tocó el catálogo (o es anterior a la migración).
          catalog_queries: Json | null
          // T3, plan "Nada se pierde en un corte ni en un deploy" (21/9/2026,
          // migración 20260921040000): seis columnas de telemetría del turno
          // completo, nullable y SIN backfill -- lo viejo no se puede
          // reconstruir, mismo estilo que `cached_input_tokens` de arriba.
          classification_ms: number | null
          conversation_id: string
          created_at: string
          customer_message: string | null
          delivery_ms: number | null
          escalation_area: string | null
          escalation_motivo: string | null
          generation_ms: number | null
          id: string
          input_tokens: number | null
          intent: string | null
          model: string | null
          output_tokens: number | null
          playbook_id: string | null
          // T4a, plan "La escalada se hace una vez y la búsqueda responde"
          // (21/9/2026, migración 20260921020000): a diferencia de las demás
          // columnas de tokens de arriba (nullable, "no se sabe"), esta nace
          // `not null default 0` porque `0` tokens de razonamiento medidos es
          // un valor legítimo y distinto de "no se midió" — mismo estilo que
          // `cede_al_inventario` (l. 420), sin `| null` en Row y opcional sin
          // `| null` en Insert/Update.
          reasoning_tokens: number
          steps: number | null
          summary: string | null
          tools_used: string | null
          total_tokens: number | null
          wait_ms: number | null
        }
        Insert: {
          action: string
          agent_version?: string
          cached_input_tokens?: number | null
          catalog_queries?: Json | null
          classification_ms?: number | null
          conversation_id: string
          created_at?: string
          customer_message?: string | null
          delivery_ms?: number | null
          escalation_area?: string | null
          escalation_motivo?: string | null
          generation_ms?: number | null
          id?: string
          input_tokens?: number | null
          intent?: string | null
          model?: string | null
          output_tokens?: number | null
          playbook_id?: string | null
          reasoning_tokens?: number
          steps?: number | null
          summary?: string | null
          tools_used?: string | null
          total_tokens?: number | null
          wait_ms?: number | null
        }
        Update: {
          action?: string
          agent_version?: string
          cached_input_tokens?: number | null
          catalog_queries?: Json | null
          classification_ms?: number | null
          conversation_id?: string
          created_at?: string
          customer_message?: string | null
          delivery_ms?: number | null
          escalation_area?: string | null
          escalation_motivo?: string | null
          generation_ms?: number | null
          id?: string
          input_tokens?: number | null
          intent?: string | null
          model?: string | null
          output_tokens?: number | null
          playbook_id?: string | null
          reasoning_tokens?: number
          steps?: number | null
          summary?: string | null
          tools_used?: string | null
          total_tokens?: number | null
          wait_ms?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "agent_turns_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_turns_playbook_id_fkey"
            columns: ["playbook_id"]
            isOneToOne: false
            referencedRelation: "ai_playbooks"
            referencedColumns: ["id"]
          },
        ]
      }
      agents: {
        Row: {
          // T2 (16/11/2026, migración 20261116030000): áreas que atiende el asesor;
          // solo un supervisor/admin las cambia (trigger agents_role_guard).
          areas: string[]
          avatar_url: string | null
          created_at: string
          display_name: string
          full_name: string | null
          id: string
          is_active: boolean
          last_assigned_at: string | null
          role: string
          updated_at: string
        }
        Insert: {
          areas?: string[]
          avatar_url?: string | null
          created_at?: string
          display_name: string
          full_name?: string | null
          id: string
          is_active?: boolean
          last_assigned_at?: string | null
          role?: string
          updated_at?: string
        }
        Update: {
          areas?: string[]
          avatar_url?: string | null
          created_at?: string
          display_name?: string
          full_name?: string | null
          id?: string
          is_active?: boolean
          last_assigned_at?: string | null
          role?: string
          updated_at?: string
        }
        Relationships: []
      }
      // Tipos a mano (18/9/2026, plan "Seba atiende el mostrador", T5): esta
      // tabla nace en la migración 20260917020000_ai_lessons.sql. Se copian
      // las columnas y los CHECK de ahí a mano, mismo criterio que
      // knowledge_entries un poco más abajo -- el generador de tipos no
      // corre en este repo.
      ai_lessons: {
        Row: {
          contact_id: string | null
          content: string
          conversation_id: string | null
          created_at: string
          created_by: string | null
          id: string
          is_active: boolean
          kind: string
          message_excerpt: string | null
          message_id: string | null
          scope: string
          synonym_from: string | null
          synonym_to: string | null
          updated_at: string
        }
        Insert: {
          contact_id?: string | null
          content: string
          conversation_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          kind?: string
          message_excerpt?: string | null
          message_id?: string | null
          scope: string
          synonym_from?: string | null
          synonym_to?: string | null
          updated_at?: string
        }
        Update: {
          contact_id?: string | null
          content?: string
          conversation_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_active?: boolean
          kind?: string
          message_excerpt?: string | null
          message_id?: string | null
          scope?: string
          synonym_from?: string | null
          synonym_to?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_lessons_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_lessons_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_lessons_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_lessons_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_playbook_tags: {
        Row: {
          created_at: string
          playbook_id: string
          tag_id: string
        }
        Insert: {
          created_at?: string
          playbook_id: string
          tag_id: string
        }
        Update: {
          created_at?: string
          playbook_id?: string
          tag_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_playbook_tags_playbook_id_fkey"
            columns: ["playbook_id"]
            isOneToOne: false
            referencedRelation: "ai_playbooks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_playbook_tags_tag_id_fkey"
            columns: ["tag_id"]
            isOneToOne: false
            referencedRelation: "tags"
            referencedColumns: ["id"]
          },
        ]
      }
      // Tipo a mano (21/9/2026, plan "El catálogo configurado sale siempre",
      // T1): `cede_al_inventario` nace en la migración 20260921010000. Se
      // copia la columna a mano, mismo criterio que `ai_lessons`/
      // `catalog_links` un poco más abajo -- el generador de tipos no corre
      // en este repo. T5 (28/9/2026): `disponible_en_espera` nace en la
      // migración 20260928030000, copiada a mano igual.
      ai_playbooks: {
        Row: {
          after_send: string
          attachment_type: string | null
          attachment_url: string | null
          cede_al_inventario: boolean
          created_at: string
          disponible_en_espera: boolean
          id: string
          is_active: boolean
          name: string
          response_text: string
          trigger_description: string
          updated_at: string
        }
        Insert: {
          after_send?: string
          attachment_type?: string | null
          attachment_url?: string | null
          cede_al_inventario?: boolean
          created_at?: string
          disponible_en_espera?: boolean
          id?: string
          is_active?: boolean
          name: string
          response_text: string
          trigger_description: string
          updated_at?: string
        }
        Update: {
          after_send?: string
          attachment_type?: string | null
          attachment_url?: string | null
          cede_al_inventario?: boolean
          created_at?: string
          disponible_en_espera?: boolean
          id?: string
          is_active?: boolean
          name?: string
          response_text?: string
          trigger_description?: string
          updated_at?: string
        }
        Relationships: []
      }
      bcv_fetch_status: {
        Row: {
          consecutive_failures: number
          id: boolean
          last_attempt_at: string | null
          last_error: string | null
          last_failure_at: string | null
          last_success_at: string | null
          updated_at: string
        }
        Insert: {
          consecutive_failures?: number
          id?: boolean
          last_attempt_at?: string | null
          last_error?: string | null
          last_failure_at?: string | null
          last_success_at?: string | null
          updated_at?: string
        }
        Update: {
          consecutive_failures?: number
          id?: boolean
          last_attempt_at?: string | null
          last_error?: string | null
          last_failure_at?: string | null
          last_success_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      catalog_links: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          key: string
          label: string
          sort_order: number
          updated_at: string
          updated_by: string | null
          url: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          key: string
          label: string
          sort_order?: number
          updated_at?: string
          updated_by?: string | null
          url: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          key?: string
          label?: string
          sort_order?: number
          updated_at?: string
          updated_by?: string | null
          url?: string
        }
        Relationships: [
          {
            foreignKeyName: "catalog_links_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      contact_tags: {
        Row: {
          contact_id: string
          created_at: string
          tag_id: string
        }
        Insert: {
          contact_id: string
          created_at?: string
          tag_id: string
        }
        Update: {
          contact_id?: string
          created_at?: string
          tag_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "contact_tags_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contact_tags_tag_id_fkey"
            columns: ["tag_id"]
            isOneToOne: false
            referencedRelation: "tags"
            referencedColumns: ["id"]
          },
        ]
      }
      contacts: {
        Row: {
          address: string | null
          avatar_url: string | null
          cedula_number: string | null
          cedula_type: string | null
          city: string | null
          created_at: string
          display_name: string | null
          id: string
          instagram_channel_id: string | null
          instagram_scoped_id: string | null
          instagram_username: string | null
          phone_number: string | null
          profile_name: string | null
          search_text: string | null
          state: string | null
          updated_at: string
        }
        Insert: {
          address?: string | null
          avatar_url?: string | null
          cedula_number?: string | null
          cedula_type?: string | null
          city?: string | null
          created_at?: string
          display_name?: string | null
          id?: string
          instagram_channel_id?: string | null
          instagram_scoped_id?: string | null
          instagram_username?: string | null
          phone_number?: string | null
          profile_name?: string | null
          state?: string | null
          updated_at?: string
        }
        Update: {
          address?: string | null
          avatar_url?: string | null
          cedula_number?: string | null
          cedula_type?: string | null
          city?: string | null
          created_at?: string
          display_name?: string | null
          id?: string
          instagram_channel_id?: string | null
          instagram_scoped_id?: string | null
          instagram_username?: string | null
          phone_number?: string | null
          profile_name?: string | null
          state?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "contacts_instagram_channel_id_fkey"
            columns: ["instagram_channel_id"]
            isOneToOne: false
            referencedRelation: "instagram_channels"
            referencedColumns: ["id"]
          },
        ]
      }
      conversation_cart_items: {
        Row: {
          // T8 (28/9/2026, migración 20260929010000): carrito persistente de una
          // conversación. Sin precio a propósito: es el vigente (products + BCV).
          added_by: string | null
          conversation_id: string
          created_at: string
          id: string
          origin: string
          // 14/10/2026 (migración 20261014010000): 'promocion' | 'estandar'.
          price_kind: string
          product_id: string
          quantity: number
          quote_id: string | null
          updated_at: string
        }
        Insert: {
          added_by?: string | null
          conversation_id: string
          created_at?: string
          id?: string
          origin: string
          price_kind?: string
          product_id: string
          quantity: number
          quote_id?: string | null
          updated_at?: string
        }
        Update: {
          added_by?: string | null
          conversation_id?: string
          created_at?: string
          id?: string
          origin?: string
          price_kind?: string
          product_id?: string
          quantity?: number
          quote_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_cart_items_added_by_fkey"
            columns: ["added_by"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_cart_items_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_cart_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_cart_items_quote_id_fkey"
            columns: ["quote_id"]
            isOneToOne: false
            referencedRelation: "conversation_quotes"
            referencedColumns: ["id"]
          },
        ]
      }
      conversation_delay_episodes: {
        Row: {
          // T10a (29/9/2026, migración 20260929020000): un episodio de espera sin
          // atender por fila; la PK (conversation_id, episode_at) es el candado de
          // idempotencia del cron de demora. RLS sin políticas: solo service_role.
          agentes_previos: string[]
          conversation_id: string
          created_at: string
          episode_at: string
          origen: string
          reassignments: number
          responded_at: string | null
          supervisor_notified_at: string | null
          ultima_reasignacion_at: string | null
        }
        Insert: {
          agentes_previos?: string[]
          conversation_id: string
          created_at?: string
          episode_at: string
          origen: string
          reassignments?: number
          responded_at?: string | null
          supervisor_notified_at?: string | null
          ultima_reasignacion_at?: string | null
        }
        Update: {
          agentes_previos?: string[]
          conversation_id?: string
          created_at?: string
          episode_at?: string
          origen?: string
          reassignments?: number
          responded_at?: string | null
          supervisor_notified_at?: string | null
          ultima_reasignacion_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "conversation_delay_episodes_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      conversation_handoffs: {
        Row: {
          conversation_id: string
          created_at: string
          created_by: string
          from_id: string | null
          from_kind: string | null
          id: string
          reason: string
          to_id: string | null
          to_kind: string
        }
        Insert: {
          conversation_id: string
          created_at?: string
          created_by?: string
          from_id?: string | null
          from_kind?: string | null
          id?: string
          reason: string
          to_id?: string | null
          to_kind: string
        }
        Update: {
          conversation_id?: string
          created_at?: string
          created_by?: string
          from_id?: string | null
          from_kind?: string | null
          id?: string
          reason?: string
          to_id?: string | null
          to_kind?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_handoffs_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      conversation_quotes: {
        Row: {
          bcv_rate: number
          conversation_id: string
          id: string
          price_bs: number
          price_usd: number
          product_id: string | null
          product_name: string
          quoted_at: string
        }
        Insert: {
          bcv_rate: number
          conversation_id: string
          id?: string
          price_bs: number
          price_usd: number
          product_id?: string | null
          product_name: string
          quoted_at?: string
        }
        Update: {
          bcv_rate?: number
          conversation_id?: string
          id?: string
          price_bs?: number
          price_usd?: number
          product_id?: string | null
          product_name?: string
          quoted_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_quotes_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversation_quotes_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      conversations: {
        Row: {
          active_tool: string | null
          ai_enabled: boolean
          ai_turn_lock_token: string | null
          ai_turn_lock_until: string | null
          ai_turn_running: boolean
          assigned_agent_id: string | null
          // Existe desde 20260822080000_agent_metrics.sql; faltaba acá porque
          // estos tipos estaban desactualizados (10/9/2026).
          assigned_at: string | null
          // Sello de la última devolución humana a la IA (migración
          // 20260916010000, "La IA no vuelve a pedir lo que ya pidió" —
          // revisión, 16/9/2026): copia `last_customer_message_at` en el
          // instante en que la fila entra a "IA encendida y sin asesor"
          // (`handle_conversation_ai_resume()`). Reemplaza a
          // `awaiting_any_reply`, la columna del diseño del 15/9 que este
          // plan descartó (medía "¿salió algo después del último mensaje?",
          // pregunta que no distinguía un mensaje del cliente ANTERIOR a una
          // devolución de uno posterior — ver el caso 5 del plan).
          ai_resume_cutoff_at: string | null
          contact_id: string
          created_at: string
          deal_closed_at: string | null
          deal_closed_by: string | null
          deal_payment_method: string | null
          deal_payment_proof_url: string | null
          deal_status: string
          deal_verified: boolean
          deal_verified_at: string | null
          deal_verified_by: string | null
          // T2 (16/11/2026, migración 20261116030000): las escribirá Seba v2 en la
          // entrega 3; hoy nadie las escribe.
          escalation_area: string | null
          handoff_confirmation_pending_at: string | null
          id: string
          intent: string | null
          journey_stage: string | null
          last_customer_message_at: string | null
          last_message_at: string | null
          last_message_direction: string | null
          last_message_preview: string | null
          last_message_status: string | null
          last_reply_at: string | null
          last_reply_sender: string | null
          // Columna GENERADA (migración 20260916010000): `last_customer_message_at
          // is not null and (ai_resume_cutoff_at is null or
          // last_customer_message_at > ai_resume_cutoff_at)`. Solo en Row —una
          // columna generada no se escribe por Insert/Update, Postgres la
          // calcula sola. `awaiting_reply`, su prima generada desde
          // 20260825050000, sigue sin declararse acá (deuda anterior, ver la
          // nota de `ai_resume_cutoff_at` más arriba); el código de la app no
          // exige tenerla para compilar porque usa `SupabaseClient` sin el
          // genérico `Database`.
          new_since_ai_resume: boolean | null
          order_id: string | null
          referral: Json | null
          seba_pedido: Json | null
          status: string
          manually_unread: boolean
          unread_count: number
          updated_at: string
          welcome_sent_at: string | null
          instagram_channel_id: string | null
          whatsapp_channel_id: string | null
        }
        Insert: {
          active_tool?: string | null
          ai_enabled?: boolean
          ai_turn_lock_token?: string | null
          ai_turn_lock_until?: string | null
          ai_turn_running?: boolean
          assigned_agent_id?: string | null
          assigned_at?: string | null
          ai_resume_cutoff_at?: string | null
          contact_id: string
          created_at?: string
          deal_closed_at?: string | null
          deal_closed_by?: string | null
          deal_payment_method?: string | null
          deal_payment_proof_url?: string | null
          deal_status?: string
          deal_verified?: boolean
          deal_verified_at?: string | null
          deal_verified_by?: string | null
          escalation_area?: string | null
          handoff_confirmation_pending_at?: string | null
          id?: string
          intent?: string | null
          journey_stage?: string | null
          last_customer_message_at?: string | null
          last_message_at?: string | null
          last_message_direction?: string | null
          last_message_preview?: string | null
          last_message_status?: string | null
          last_reply_at?: string | null
          last_reply_sender?: string | null
          order_id?: string | null
          referral?: Json | null
          seba_pedido?: Json | null
          status?: string
          manually_unread?: boolean
          unread_count?: number
          updated_at?: string
          welcome_sent_at?: string | null
          instagram_channel_id?: string | null
          whatsapp_channel_id?: string | null
        }
        Update: {
          active_tool?: string | null
          ai_enabled?: boolean
          ai_turn_lock_token?: string | null
          ai_turn_lock_until?: string | null
          ai_turn_running?: boolean
          assigned_agent_id?: string | null
          assigned_at?: string | null
          ai_resume_cutoff_at?: string | null
          contact_id?: string
          created_at?: string
          deal_closed_at?: string | null
          deal_closed_by?: string | null
          deal_payment_method?: string | null
          deal_payment_proof_url?: string | null
          deal_status?: string
          deal_verified?: boolean
          deal_verified_at?: string | null
          deal_verified_by?: string | null
          escalation_area?: string | null
          handoff_confirmation_pending_at?: string | null
          id?: string
          intent?: string | null
          journey_stage?: string | null
          last_customer_message_at?: string | null
          last_message_at?: string | null
          last_message_direction?: string | null
          last_message_preview?: string | null
          last_message_status?: string | null
          last_reply_at?: string | null
          last_reply_sender?: string | null
          order_id?: string | null
          referral?: Json | null
          seba_pedido?: Json | null
          status?: string
          manually_unread?: boolean
          unread_count?: number
          updated_at?: string
          welcome_sent_at?: string | null
          instagram_channel_id?: string | null
          whatsapp_channel_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "conversations_instagram_channel_id_fkey"
            columns: ["instagram_channel_id"]
            isOneToOne: false
            referencedRelation: "instagram_channels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_assigned_agent_id_fkey"
            columns: ["assigned_agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_deal_closed_by_fkey"
            columns: ["deal_closed_by"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_deal_verified_by_fkey"
            columns: ["deal_verified_by"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "conversations_whatsapp_channel_id_fkey"
            columns: ["whatsapp_channel_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_channels"
            referencedColumns: ["id"]
          },
        ]
      }
      exchange_rates: {
        Row: {
          fetched_at: string
          fetched_on: string | null
          rate_date: string
          source: string
          usd_to_ves: number
        }
        Insert: {
          fetched_at?: string
          fetched_on?: string | null
          rate_date: string
          source?: string
          usd_to_ves: number
        }
        Update: {
          fetched_at?: string
          fetched_on?: string | null
          rate_date?: string
          source?: string
          usd_to_ves?: number
        }
        Relationships: []
      }
      familias_motor: {
        Row: {
          codigo_motor: string
          created_at: string
          descripcion: string | null
          id: number
        }
        Insert: {
          codigo_motor: string
          created_at?: string
          descripcion?: string | null
          id?: number
        }
        Update: {
          codigo_motor?: string
          created_at?: string
          descripcion?: string | null
          id?: number
        }
        Relationships: []
      }
      invoices: {
        Row: {
          bcv_rate: number | null
          contact_id: string
          conversation_id: string | null
          created_at: string
          currency: string
          customer: Json
          id: string
          issued_at: string | null
          issued_by: string | null
          items: Json
          notes: string | null
          number: number
          order_id: string | null
          status: string
          subtotal: number
          tax_amount: number
          tax_rate: number
          total: number
          updated_at: string
          voided_at: string | null
        }
        Insert: {
          bcv_rate?: number | null
          contact_id: string
          conversation_id?: string | null
          created_at?: string
          currency?: string
          customer: Json
          id?: string
          issued_at?: string | null
          issued_by?: string | null
          items: Json
          notes?: string | null
          number?: number
          order_id?: string | null
          status?: string
          subtotal: number
          tax_amount: number
          tax_rate?: number
          total: number
          updated_at?: string
          voided_at?: string | null
        }
        Update: {
          bcv_rate?: number | null
          contact_id?: string
          conversation_id?: string | null
          created_at?: string
          currency?: string
          customer?: Json
          id?: string
          issued_at?: string | null
          issued_by?: string | null
          items?: Json
          notes?: string | null
          number?: number
          order_id?: string | null
          status?: string
          subtotal?: number
          tax_amount?: number
          tax_rate?: number
          total?: number
          updated_at?: string
          voided_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoices_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_issued_by_fkey"
            columns: ["issued_by"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      knowledge_categories: {
        Row: {
          created_at: string
          description: string | null
          id: string
          name: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          name: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          name?: string
          updated_at?: string
        }
        Relationships: []
      }
      knowledge_entries: {
        Row: {
          category_id: string
          content: string
          created_at: string
          id: string
          is_active: boolean
          source_filename: string | null
          title: string
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          category_id: string
          content: string
          created_at?: string
          id?: string
          is_active?: boolean
          source_filename?: string | null
          title: string
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          category_id?: string
          content?: string
          created_at?: string
          id?: string
          is_active?: boolean
          source_filename?: string | null
          title?: string
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "knowledge_entries_category_id_fkey"
            columns: ["category_id"]
            isOneToOne: false
            referencedRelation: "knowledge_categories"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "knowledge_entries_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      message_readings: {
        Row: {
          audio_seconds: number | null
          conversation_id: string
          cost_usd: number | null
          created_at: string
          duration_ms: number | null
          error: string | null
          fields: Json | null
          input_tokens: number | null
          kind: string
          message_id: string
          model: string | null
          output_tokens: number | null
          status: string
          text: string | null
          updated_at: string
        }
        Insert: {
          audio_seconds?: number | null
          conversation_id: string
          cost_usd?: number | null
          created_at?: string
          duration_ms?: number | null
          error?: string | null
          fields?: Json | null
          input_tokens?: number | null
          kind: string
          message_id: string
          model?: string | null
          output_tokens?: number | null
          status: string
          text?: string | null
          updated_at?: string
        }
        Update: {
          audio_seconds?: number | null
          conversation_id?: string
          cost_usd?: number | null
          created_at?: string
          duration_ms?: number | null
          error?: string | null
          fields?: Json | null
          input_tokens?: number | null
          kind?: string
          message_id?: string
          model?: string | null
          output_tokens?: number | null
          status?: string
          text?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "message_readings_message_id_fkey"
            columns: ["message_id"]
            isOneToOne: true
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "message_readings_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          content: string | null
          conversation_id: string
          created_at: string
          direction: string
          id: string
          is_internal_note: boolean
          is_auto_reply: boolean
          media_url: string | null
          message_type: string
          payload: Json | null
          reply_to_message_id: string | null
          sender_agent_id: string | null
          sender_type: string
          template_name: string | null
          instagram_message_id: string | null
          whatsapp_message_id: string | null
          reaction_emoji: string | null
          whatsapp_status: string | null
          whatsapp_error_code: number | null
          whatsapp_error_detail: string | null
        }
        Insert: {
          content?: string | null
          conversation_id: string
          created_at?: string
          direction: string
          id?: string
          is_internal_note?: boolean
          is_auto_reply?: boolean
          media_url?: string | null
          message_type?: string
          payload?: Json | null
          reply_to_message_id?: string | null
          sender_agent_id?: string | null
          sender_type: string
          template_name?: string | null
          instagram_message_id?: string | null
          whatsapp_message_id?: string | null
          reaction_emoji?: string | null
          whatsapp_status?: string | null
          whatsapp_error_code?: number | null
          whatsapp_error_detail?: string | null
        }
        Update: {
          content?: string | null
          conversation_id?: string
          created_at?: string
          direction?: string
          id?: string
          is_internal_note?: boolean
          is_auto_reply?: boolean
          media_url?: string | null
          message_type?: string
          payload?: Json | null
          reply_to_message_id?: string | null
          sender_agent_id?: string | null
          sender_type?: string
          template_name?: string | null
          instagram_message_id?: string | null
          whatsapp_message_id?: string | null
          reaction_emoji?: string | null
          whatsapp_status?: string | null
          whatsapp_error_code?: number | null
          whatsapp_error_detail?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_reply_to_message_id_fkey"
            columns: ["reply_to_message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_sender_agent_id_fkey"
            columns: ["sender_agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      metas_venta: {
        Row: {
          canal: string
          created_at: string
          created_by: string | null
          monto_usd: number
          vigente_desde: string
        }
        Insert: {
          canal: string
          created_at?: string
          created_by?: string | null
          monto_usd: number
          vigente_desde: string
        }
        Update: {
          canal?: string
          created_at?: string
          created_by?: string | null
          monto_usd?: number
          vigente_desde?: string
        }
        Relationships: [
          {
            foreignKeyName: "metas_venta_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      model_pricing: {
        Row: {
          input_price_per_million: number
          model: string
          output_price_per_million: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          input_price_per_million: number
          model: string
          output_price_per_million: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          input_price_per_million?: number
          model?: string
          output_price_per_million?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "model_pricing_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      modelo_motor_nexo: {
        Row: {
          familia_motor_id: number
          modelo_comercial_id: number
        }
        Insert: {
          familia_motor_id: number
          modelo_comercial_id: number
        }
        Update: {
          familia_motor_id?: number
          modelo_comercial_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "modelo_motor_nexo_familia_motor_id_fkey"
            columns: ["familia_motor_id"]
            isOneToOne: false
            referencedRelation: "familias_motor"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "modelo_motor_nexo_modelo_comercial_id_fkey"
            columns: ["modelo_comercial_id"]
            isOneToOne: false
            referencedRelation: "modelos_comerciales"
            referencedColumns: ["id"]
          },
        ]
      }
      modelos_comerciales: {
        Row: {
          anio_desde: number | null
          anio_hasta: number | null
          created_at: string
          id: number
          marca: string
          modelo: string
        }
        Insert: {
          anio_desde?: number | null
          anio_hasta?: number | null
          created_at?: string
          id?: number
          marca: string
          modelo: string
        }
        Update: {
          anio_desde?: number | null
          anio_hasta?: number | null
          created_at?: string
          id?: number
          marca?: string
          modelo?: string
        }
        Relationships: []
      }
      notes: {
        Row: {
          agent_id: string | null
          contact_id: string
          content: string
          created_at: string
          id: string
        }
        Insert: {
          agent_id?: string | null
          contact_id: string
          content: string
          created_at?: string
          id?: string
        }
        Update: {
          agent_id?: string | null
          contact_id?: string
          content?: string
          created_at?: string
          id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notes_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notes_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
        ]
      }
      order_items: {
        Row: {
          description: string
          id: string
          order_id: string
          product_id: string | null
          quantity: number
          unit_price: number
        }
        Insert: {
          description: string
          id?: string
          order_id: string
          product_id?: string | null
          quantity?: number
          unit_price: number
        }
        Update: {
          description?: string
          id?: string
          order_id?: string
          product_id?: string | null
          quantity?: number
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          bcv_rate: number | null
          contact_id: string
          created_at: string
          currency: string
          id: string
          purchased_at: string
          saint_invoice_number: string | null
          total_amount: number
        }
        Insert: {
          bcv_rate?: number | null
          contact_id: string
          created_at?: string
          currency?: string
          id?: string
          purchased_at?: string
          saint_invoice_number?: string | null
          total_amount: number
        }
        Update: {
          bcv_rate?: number | null
          contact_id?: string
          created_at?: string
          currency?: string
          id?: string
          purchased_at?: string
          saint_invoice_number?: string | null
          total_amount?: number
        }
        Relationships: [
          {
            foreignKeyName: "orders_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
        ]
      }
      // 16/11/2026 (migración 20261116020000, plan "Entrega 2 de Seba v2"):
      // formas de pago de contado. Cashea no va aquí (CHECK sobre `key`).
      payment_methods: {
        Row: {
          currency: string
          instructions: string
          is_active: boolean
          key: string
          label: string
          seba_entrega: boolean
          sort_order: number
          updated_at: string
          updated_by: string | null
        }
        Insert: {
          currency: string
          instructions: string
          is_active?: boolean
          key: string
          label: string
          seba_entrega?: boolean
          sort_order?: number
          updated_at?: string
          updated_by?: string | null
        }
        Update: {
          currency?: string
          instructions?: string
          is_active?: boolean
          key?: string
          label?: string
          seba_entrega?: boolean
          sort_order?: number
          updated_at?: string
          updated_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payment_methods_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      // 21/10/2026 (migración 20261021010000, plan "Presupuestos y mensajes
      // rápidos"): renglones de un presupuesto guardado. No se actualizan, se
      // reemplazan (sin grant de UPDATE). La caja no puede guardar 'estandar'.
      presupuesto_items: {
        Row: {
          created_at: string
          id: string
          // Precio unitario vigente al guardar: solo referencia, se cobra el de hoy.
          precio_cotizado_usd: number | null
          presupuesto_id: string
          // 'promocion' | 'estandar'
          price_kind: string
          product_id: string
          quantity: number
        }
        Insert: {
          created_at?: string
          id?: string
          precio_cotizado_usd?: number | null
          presupuesto_id: string
          price_kind?: string
          product_id: string
          quantity: number
        }
        Update: {
          created_at?: string
          id?: string
          precio_cotizado_usd?: number | null
          presupuesto_id?: string
          price_kind?: string
          product_id?: string
          quantity?: number
        }
        Relationships: [
          {
            foreignKeyName: "presupuesto_items_presupuesto_id_fkey"
            columns: ["presupuesto_id"]
            isOneToOne: false
            referencedRelation: "presupuestos"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "presupuesto_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      // 21/10/2026 (migración 20261021010000): presupuestos guardados por
      // cliente. Se escriben por la RPC `guardar_presupuesto`.
      presupuestos: {
        Row: {
          cliente_apellido: string
          cliente_nombre: string
          contact_id: string | null
          conversation_id: string | null
          created_at: string
          created_by: string | null
          id: string
          nota: string | null
          // 'inventario' | 'chat'
          origen: string
          // Referencia (D1): nunca se cobra, se factura el precio de hoy.
          total_cotizado_usd: number | null
          updated_at: string
        }
        Insert: {
          cliente_apellido: string
          cliente_nombre: string
          contact_id?: string | null
          conversation_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          nota?: string | null
          origen?: string
          total_cotizado_usd?: number | null
          updated_at?: string
        }
        Update: {
          cliente_apellido?: string
          cliente_nombre?: string
          contact_id?: string | null
          conversation_id?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          nota?: string | null
          origen?: string
          total_cotizado_usd?: number | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "presupuestos_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "presupuestos_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "presupuestos_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      product_compatibility: {
        Row: {
          id: string
          moto_brand: string
          moto_model: string
          product_id: string
        }
        Insert: {
          id?: string
          moto_brand: string
          moto_model: string
          product_id: string
        }
        Update: {
          id?: string
          moto_brand?: string
          moto_model?: string
          product_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_compatibility_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          brand: string | null
          created_at: string
          currency: string
          description: string | null
          id: string
          is_active: boolean
          name: string
          price: number
          saint_added_at: string | null
          saint_code: string | null
          saint_removed_at: string | null
          search_text: string | null
          stock_quantity: number
          updated_at: string
          weight_kg: number | null
        }
        Insert: {
          brand?: string | null
          created_at?: string
          currency?: string
          description?: string | null
          id?: string
          is_active?: boolean
          name: string
          price: number
          saint_added_at?: string | null
          saint_code?: string | null
          saint_removed_at?: string | null
          stock_quantity?: number
          updated_at?: string
          weight_kg?: number | null
        }
        Update: {
          brand?: string | null
          created_at?: string
          currency?: string
          description?: string | null
          id?: string
          is_active?: boolean
          name?: string
          price?: number
          saint_added_at?: string | null
          saint_code?: string | null
          saint_removed_at?: string | null
          stock_quantity?: number
          updated_at?: string
          weight_kg?: number | null
        }
        Relationships: []
      }
      quick_replies: {
        Row: {
          content: string
          created_at: string
          id: string
          label: string
          media_paths: string[]
          owner_id: string | null
          updated_at: string
        }
        Insert: {
          content: string
          created_at?: string
          id?: string
          label: string
          media_paths?: string[]
          owner_id?: string | null
          updated_at?: string
        }
        Update: {
          content?: string
          created_at?: string
          id?: string
          label?: string
          media_paths?: string[]
          owner_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "quick_replies_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      // 21/10/2026 (migración 20261021020000): un uso por cada envío de un
      // mensaje rápido. Sin política de select: se lee solo por la RPC
      // `quick_replies_mas_usados`; authenticated solo inserta.
      quick_reply_uses: {
        Row: {
          agent_id: string
          conversation_id: string | null
          id: string
          quick_reply_id: string
          used_at: string
        }
        Insert: {
          agent_id?: string
          conversation_id?: string | null
          id?: string
          quick_reply_id: string
          used_at?: string
        }
        Update: {
          agent_id?: string
          conversation_id?: string | null
          id?: string
          quick_reply_id?: string
          used_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "quick_reply_uses_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quick_reply_uses_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quick_reply_uses_quick_reply_id_fkey"
            columns: ["quick_reply_id"]
            isOneToOne: false
            referencedRelation: "quick_replies"
            referencedColumns: ["id"]
          },
        ]
      }
      rate_limit_hits: {
        Row: {
          bucket: string
          hit_at: string
        }
        Insert: {
          bucket: string
          hit_at?: string
        }
        Update: {
          bucket?: string
          hit_at?: string
        }
        Relationships: []
      }
      repuesto_compatibilidad_modelo: {
        Row: {
          codprod: string
          modelo_comercial_id: number
        }
        Insert: {
          codprod: string
          modelo_comercial_id: number
        }
        Update: {
          codprod?: string
          modelo_comercial_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "repuesto_compatibilidad_modelo_modelo_comercial_id_fkey"
            columns: ["modelo_comercial_id"]
            isOneToOne: false
            referencedRelation: "modelos_comerciales"
            referencedColumns: ["id"]
          },
        ]
      }
      repuesto_compatibilidad_motor: {
        Row: {
          codprod: string
          familia_motor_id: number
        }
        Insert: {
          codprod: string
          familia_motor_id: number
        }
        Update: {
          codprod?: string
          familia_motor_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "repuesto_compatibilidad_motor_familia_motor_id_fkey"
            columns: ["familia_motor_id"]
            isOneToOne: false
            referencedRelation: "familias_motor"
            referencedColumns: ["id"]
          },
        ]
      }
      // T4 de «Seba v2 entrena 48 h en la sombra» (29/11/2026, migración
      // 20261129010000): resumen de cada corrida de los scripts de entrenamiento
      // (sin texto de clientes). Solo service_role; la app lee por la RPC
      // `sombra_entrenamiento`, nunca con un select directo.
      seba_entrenamiento_corridas: {
        Row: {
          costo_usd: number | null
          created_at: string
          id: string
          resumen: Json
          tipo: string
        }
        Insert: {
          costo_usd?: number | null
          created_at?: string
          id?: string
          resumen: Json
          tipo: string
        }
        Update: {
          costo_usd?: number | null
          created_at?: string
          id?: string
          resumen?: Json
          tipo?: string
        }
        Relationships: []
      }
      // S1 (17/11/2026, migración 20261117010000): revisión de un supervisor
      // sobre un borrador de sombra/copiloto. Una por borrador.
      shadow_reviews: {
        Row: {
          correccion: string | null
          destino: string | null
          draft_id: string
          error_tipo: string | null
          reviewed_at: string
          reviewed_by: string
          veredicto: string
        }
        Insert: {
          correccion?: string | null
          destino?: string | null
          draft_id: string
          error_tipo?: string | null
          reviewed_at?: string
          reviewed_by: string
          veredicto: string
        }
        Update: {
          correccion?: string | null
          destino?: string | null
          draft_id?: string
          error_tipo?: string | null
          reviewed_at?: string
          reviewed_by?: string
          veredicto?: string
        }
        Relationships: [
          {
            foreignKeyName: "shadow_reviews_draft_id_fkey"
            columns: ["draft_id"]
            isOneToOne: true
            referencedRelation: "agent_shadow_drafts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shadow_reviews_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
        ]
      }
      sinonimos_busqueda: {
        Row: {
          created_at: string
          id: number
          termino_catalogo: string
          termino_jerga: string
        }
        Insert: {
          created_at?: string
          id?: number
          termino_catalogo: string
          termino_jerga: string
        }
        Update: {
          created_at?: string
          id?: number
          termino_catalogo?: string
          termino_jerga?: string
        }
        Relationships: []
      }
      stickers: {
        Row: {
          animated: boolean
          created_at: string
          created_by: string | null
          id: string
          name: string | null
          source_message_id: string | null
          storage_path: string
        }
        Insert: {
          animated?: boolean
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string | null
          source_message_id?: string | null
          storage_path: string
        }
        Update: {
          animated?: boolean
          created_at?: string
          created_by?: string | null
          id?: string
          name?: string | null
          source_message_id?: string | null
          storage_path?: string
        }
        Relationships: [
          {
            foreignKeyName: "stickers_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stickers_source_message_id_fkey"
            columns: ["source_message_id"]
            isOneToOne: false
            referencedRelation: "messages"
            referencedColumns: ["id"]
          },
        ]
      }
      tags: {
        Row: {
          color: string
          created_at: string
          id: string
          label: string
        }
        Insert: {
          color?: string
          created_at?: string
          id?: string
          label: string
        }
        Update: {
          color?: string
          created_at?: string
          id?: string
          label?: string
        }
        Relationships: []
      }
      templates: {
        Row: {
          body_preview: string
          category: string
          created_at: string
          id: string
          language: string
          name: string
          status: string
          whatsapp_channel_id: string | null
        }
        Insert: {
          body_preview: string
          category?: string
          created_at?: string
          id?: string
          language?: string
          name: string
          status?: string
          whatsapp_channel_id?: string | null
        }
        Update: {
          body_preview?: string
          category?: string
          created_at?: string
          id?: string
          language?: string
          name?: string
          status?: string
          whatsapp_channel_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "templates_whatsapp_channel_id_fkey"
            columns: ["whatsapp_channel_id"]
            isOneToOne: false
            referencedRelation: "whatsapp_channels"
            referencedColumns: ["id"]
          },
        ]
      }
      instagram_channels: {
        Row: {
          id: string
          instagram_account_id: string
          label: string
          status: string
          username: string | null
        }
        Insert: {
          id?: string
          instagram_account_id: string
          label: string
          status?: string
          username?: string | null
        }
        Update: {
          id?: string
          instagram_account_id?: string
          label?: string
          status?: string
          username?: string | null
        }
        Relationships: []
      }
      whatsapp_channels: {
        Row: {
          access_token_secret_ref: string | null
          account_restrictions: Json | null
          created_at: string
          health_updated_at: string | null
          id: string
          is_active: boolean
          label: string
          messaging_limit: string | null
          phone_number: string
          phone_number_id: string | null
          quality_rating: string | null
          status: string
          updated_at: string
          waba_id: string | null
        }
        Insert: {
          access_token_secret_ref?: string | null
          account_restrictions?: Json | null
          created_at?: string
          health_updated_at?: string | null
          id?: string
          is_active?: boolean
          label: string
          messaging_limit?: string | null
          phone_number: string
          phone_number_id?: string | null
          quality_rating?: string | null
          status?: string
          updated_at?: string
          waba_id?: string | null
        }
        Update: {
          access_token_secret_ref?: string | null
          account_restrictions?: Json | null
          created_at?: string
          health_updated_at?: string | null
          id?: string
          is_active?: boolean
          label?: string
          messaging_limit?: string | null
          phone_number?: string
          phone_number_id?: string | null
          quality_rating?: string | null
          status?: string
          updated_at?: string
          waba_id?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      // T1 (2/12/2026, migración 20261202010000): acceso por equipo. Las formas de los
      // jsonb están documentadas en la cabecera de la migración.
      acceso_aprobar_equipo: { Args: { p_equipo_id: string; p_nombre: string }; Returns: Json }
      acceso_autorizar_cuenta: {
        Args: { p_agent_id: string; p_clave: boolean; p_nombre: boolean }
        Returns: Json
      }
      acceso_bloquear_cuenta: { Args: { p_agent_id: string; p_bloquear: boolean }; Returns: Json }
      acceso_cambiar_inactividad: { Args: { p_minutos: number }; Returns: Json }
      acceso_estado_de: { Args: { p_agent_id: string; p_session_id: string }; Returns: Json }
      acceso_exigir: { Args: { p_exigir: boolean }; Returns: Json }
      acceso_inactividad: { Args: { p_actividad?: boolean }; Returns: Json }
      acceso_ok: { Args: never; Returns: boolean }
      acceso_token_cerrado: { Args: never; Returns: boolean }
      acceso_panel: { Args: never; Returns: Json }
      acceso_renombrar_equipo: { Args: { p_equipo_id: string; p_nombre: string }; Returns: Json }
      acceso_revocar_equipo: { Args: { p_equipo_id: string }; Returns: Json }
      acceso_rol: { Args: never; Returns: string }
      es_seguridad: { Args: never; Returns: boolean }
      estado_de_acceso: { Args: never; Returns: Json }
      agent_can_run: { Args: never; Returns: boolean }
      agent_day_summary: {
        Args: { p_from: string; p_to: string }
        Returns: {
          asignadas: number
          respondidas: number
          ventas: number
          monto: number
        }[]
      }
      agent_spend_today: { Args: never; Returns: number }
      // T3, plan "Nada se pierde en un corte ni en un deploy" (21/9/2026,
      // migración 20260921040000): suma cached_input_tokens/reasoning_tokens
      // y pasa a `security definer` (is_agent() una sola vez, ya no por fila
      // vía RLS) -- mismo motivo que search_conversations_by_message.
      agent_token_usage: {
        Args: { days?: number }
        Returns: {
          day: string
          input_tokens: number
          model: string
          output_tokens: number
          total_tokens: number
          cached_input_tokens: number
          reasoning_tokens: number
        }[]
      }
      // T3, plan "Nada se pierde en un corte ni en un deploy" (21/9/2026,
      // migración 20260921040000): agregado por fase de agent_turn_calls
      // para el panel de Control IA -- security definer, is_agent() una vez.
      agent_turn_calls_by_phase: {
        Args: { days?: number }
        Returns: {
          phase: string
          calls: number
          input_tokens: number
          output_tokens: number
          cached_input_tokens: number
          reasoning_tokens: number
          max_output_tokens_max: number | null
          tool_choice_none_calls: number
        }[]
      }
      // T3, plan "Nada se pierde en un corte ni en un deploy" (21/9/2026,
      // migración 20260921040000): purga diaria de agent_turn_calls, SOLO
      // service_role (la llama el cron con guarda en Redis).
      agent_turn_calls_purge: {
        Args: { retain_days?: number }
        Returns: number
      }
      ai_turn_lock_acquire: {
        Args: { p_conversation_id: string; p_lease_seconds: number; p_token: string }
        Returns: boolean
      }
      ai_turn_lock_release: {
        Args: { p_conversation_id: string; p_token: string }
        Returns: boolean
      }
      ai_turn_lock_renew: {
        Args: { p_conversation_id: string; p_lease_seconds: number; p_token: string }
        Returns: boolean
      }
      // Plan "La tasa BCV deja de fallar en silencio" (21/11/2026, migración
      // 20261121010000): registra un intento de lectura en `bcv_fetch_status`
      // de forma atómica; solo service_role la ejecuta.
      bcv_registrar_intento: {
        Args: { p_ok: boolean; p_error?: string }
        Returns: {
          consecutive_failures: number
          previous_failures: number
          previous_error: string | null
        }[]
      }
      // T2, plan "La búsqueda encuentra lo que el cliente pide" (25-26/9/2026,
      // migración 20260926010000): busca por grupos de alternativas (un grupo
      // calza si calza cualquiera), ordena y cuenta ANTES del límite --
      // `buildCatalogTool` (tools.ts) es la única que la llama, con
      // service_role. `compatibilidad` es el agregado de
      // `product_compatibility` (hoy siempre `[]`, ver CLAUDE.md).
      // T1, plan "Seba encuentra, no insiste, y el mostrador no deja a nadie
      // esperando" (28/9/2026, migración 20260928010000): firma nueva con
      // `p_opcionales` (solo desempatan) y `p_cilindrada` (solo ordena); la de
      // tres parámetros se retiró. `puntaje_moto_maximo`/`filas_con_maximo_y_moto`
      // salen SOLO de la moto con nombre (`puntaje_moto_nombre`).
      // A2, T2, plan "Seba no cotiza lo que no es" (30/9/2026, migración
      // 20260930010000): firma de NUEVE parámetros (las de cinco y ocho se retiraron).
      // `p_cilindrada` lleva también el año; `p_variantes` (grupos que se
      // cuentan TODOS a la vez) y `p_moto_marca` (solo ordena) son arreglos de
      // arreglos; `p_motos_conocidas` es un arreglo PLANO de strings (tope 200)
      // con el que la base dice si un nombre nombra alguna moto; `p_marcas_de_moto`
      // (arreglo plano, tope 50) dice cuáles de esas palabras son MARCA (bera, ek,
      // jaguar...): un nombre que solo nombra marcas y calza la marca del cliente
      // no es de otra moto. Las columnas
      // nuevas van al final; los tipos solo AGREGAN campos.
      buscar_productos: {
        Args: {
          p_terminos: Json
          p_moto?: Json
          p_limite?: number
          p_opcionales?: Json
          p_cilindrada?: Json
          p_variantes?: Json
          p_moto_marca?: Json
          p_motos_conocidas?: Json
          p_marcas_de_moto?: Json
        }
        Returns: {
          id: string
          name: string
          brand: string | null
          price: number
          currency: string
          stock_quantity: number
          updated_at: string | null
          compatibilidad: { moto_brand: string; moto_model: string }[]
          puntaje: number
          puntaje_moto: number
          puntaje_maximo: number
          filas_con_puntaje_maximo: number
          puntaje_moto_maximo: number
          filas_con_maximo_y_moto: number
          puntaje_opcional: number
          empieza_con_producto: boolean
          puntaje_moto_nombre: number
          puntaje_moto_cilindrada: number
          filas_con_maximo_y_stock: number
          puntaje_variante: number
          puntaje_moto_marca: number
          nombra_moto: boolean
          nombra_otra_moto: boolean
          es_universal: boolean
          filas_que_nombran_moto: number
          filas_universales: number
          filas_universales_con_stock: number
          filas_con_variante: number
          filas_con_variante_y_stock: number
        }[]
      }
      // A2, T2 (30/9/2026, migración 20260930010000): única fuente de los
      // patrones regex de la búsqueda (`tipo`: prod, opc, var, moto,
      // moto_marca, cil, anio; "inicio" es interno). Immutable; solo
      // service_role la ejecuta.
      patron_busqueda: {
        Args: { alt: string; tipo: string }
        Returns: string
      }
      // T2, plan "Seba encuentra, no insiste, y el mostrador no deja a nadie
      // esperando" (28/9/2026, migración 20260928020000): corrige tipeos
      // contra el vocabulario de `products`. Devuelve SOLO los términos
      // corregidos; `p_protegidos` (las motos conocidas) jamás se corrige. La
      // llama `catalog-correction.ts` con service_role.
      corregir_terminos: {
        Args: {
          p_terminos: string[]
          p_protegidos?: string[]
          p_marcas?: string[]
          p_excluidos?: string[]
        }
        Returns: { original: string; corregido: string }[]
      }
      // A2, T3 (30/9/2026, migración 20260930030000): por cada grupo de
      // alternativas dice si existe en el catálogo y si co-ocurre con la
      // cabeza (p_cabeza, 0-based). La llama `catalog-correction.ts` con
      // service_role.
      diagnosticar_terminos: {
        Args: { p_terminos: Json; p_cabeza: number }
        Returns: { grupo_idx: number; en_catalogo: boolean; con_cabeza: boolean | null }[]
      }
      claim_agent_turn: {
        Args: { p_max_attempts?: number; p_stale_seconds?: number }
        Returns: string
      }
      enqueue_agent_turn: {
        Args: { p_conversation_id: string; p_debounce_seconds?: number }
        Returns: undefined
      }
      // 25/10/2026 (plan "Enviar a SAINT"): último envío a SAINT por origen
      // (presupuesto o carrito). Lee de liminal.saint_borradores.
      borradores_saint: {
        Args: { p_origen_ids: string[] }
        Returns: {
          id: string
          origen: string
          origen_id: string
          creado_por: string | null
          cedula_tipo: string
          cedula_numero: string
          nombre: string
          apellido: string
          telefono: string
          estado: string
          numero_saint: string | null
          codclie: string | null
          cliente_creado: boolean | null
          error: string | null
          created_at: string
          procesado_at: string | null
        }[]
      }
      // 25/10/2026 (plan "Enviar a SAINT"): inserta un borrador `pendiente`
      // armando los ítems desde la base. Errores: 22023 saint_dato_invalido
      // (details en español), 42501 saint_sin_permiso, 23505 envío en curso.
      enviar_borrador_saint: {
        Args: {
          p_origen: string
          p_origen_id: string
          p_cedula_tipo: string
          p_cedula_numero: string
          p_nombre: string
          p_apellido: string
          p_telefono: string
        }
        Returns: string
      }
      finish_agent_turn: {
        Args: {
          p_conversation_id: string
          p_debounce_seconds?: number
          p_error?: string
        }
        Returns: undefined
      }
      // 21/10/2026 (migración 20261021010000): guarda (p_id null) o REEMPLAZA
      // un presupuesto y sus renglones en una sola llamada atómica. p_items:
      // [{ product_id, quantity, price_kind, precio_cotizado_usd | null }],
      // de 1 a 100. security invoker: la RLS manda. Devuelve el id.
      guardar_presupuesto: {
        Args: {
          p_id: string | null
          p_cliente_nombre: string
          p_cliente_apellido: string
          p_contact_id: string | null
          p_conversation_id: string | null
          p_origen: string
          p_nota: string | null
          p_items: Json
        }
        Returns: string
      }
      is_agent: { Args: never; Returns: boolean }
      is_supervisor_or_admin: { Args: never; Returns: boolean }
      message_activity_by_hour: {
        Args: { from_ts: string; to_ts: string; tz?: string }
        Returns: {
          agent: number
          ai: number
          hour: number
          inbound: number
        }[]
      }
      // 21/10/2026 (migración 20261021020000): ranking «Más usados» del
      // EQUIPO en [p_hasta - p_dias, p_hasta), solo de mensajes que quien
      // consulta ve (compartidos y propios). p_dias 1..90, p_limite 1..20;
      // quien no es agente (caja) recibe cero filas. security definer.
      quick_replies_mas_usados: {
        Args: { p_dias?: number; p_hasta: string; p_limite?: number }
        Returns: {
          quick_reply_id: string
          usos: number
        }[]
      }
      rate_limit_allow: {
        Args: { p_bucket: string; p_limit: number; p_window_seconds: number }
        Returns: boolean
      }
      record_handoff: {
        Args: {
          p_conversation_id: string
          p_created_by?: string
          p_from_id?: string
          p_from_kind?: string
          p_reason: string
          p_to_id?: string
          p_to_kind: string
        }
        Returns: string
      }
      // T9, plan "Seba no cotiza lo que no es" (30/9/2026, migración
      // 20260930060000): agregados de `agent_turns.catalog_queries` para la
      // pestaña «Búsquedas» de Control IA. `null` si quien llama no es agente.
      // La forma del jsonb la fija `lib/data.ts` (`fetchSearchSummary`,
      // `fetchSearchTerms`), que tolera claves ausentes.
      resumen_busquedas: {
        Args: { p_desde: string }
        Returns: Json
      }
      terminos_de_busquedas: {
        Args: { p_desde: string }
        Returns: Json
      }
      instagram_registrar_mensaje: {
        Args: {
          p_instagram_account_id: string
          p_instagram_scoped_id: string
          p_instagram_message_id: string
          p_created_at: string
          p_content: string | null
          p_message_type: string
          p_payload: Json
          p_es_salida: boolean
          p_nombre?: string | null
          p_username?: string | null
          p_agente_id?: string | null
          p_conversation_id?: string | null
        }
        Returns: string | null
      }
      search_conversations_by_message: {
        Args: { p_limit?: number; p_query: string; p_canal?: string }
        Returns: {
          content: string
          conversation_id: string
          created_at: string
          message_id: string
        }[]
      }
      // S1 (17/11/2026, migración 20261117010000): la segunda la lee el panel con
      // sesión de asesor/supervisor; la primera solo service_role.
      shadow_can_run: { Args: never; Returns: boolean }
      shadow_spend_today: { Args: never; Returns: number }
      // T4 de «Seba v2 entrena 48 h en la sombra» (29/11/2026, migración
      // 20261129010000): lo que pinta el tablero «Entrenamiento» de Control IA;
      // solo supervisor/admin (42501). `p_desde` se acota a 7 días atrás.
      sombra_entrenamiento: {
        Args: { p_desde: string }
        Returns: Json
      }
      // P1 (17/11/2026, migración 20261117020000): consumo y preparación de la
      // pestaña «Sombra»; solo supervisor/admin (42501). Lo mapea
      // `sombraResumenFromRow`.
      sombra_resumen: {
        Args: { p_desde: string; p_hasta: string }
        Returns: Json
      }
      unassigned_waiting_count: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      // T6b (30/11/2026, migración 20261130010000): ventas reales (borradores
      // SAINT `creado`) para el generador de casos de reproducción. Solo
      // service_role; el precio nunca viaja.
      ventas_saint_para_reproduccion: {
        Args: { p_desde: string }
        Returns: {
          id: string
          creado_en: string
          origen: string
          conversation_id: string | null
          contact_id: string | null
          items: Json
        }[]
      }
      // T1 (2/12/2026, 20261202010000): solo service_role; la llama /api/acceso al vincular.
      vincular_equipo: {
        Args: {
          p_agent_id: string
          p_huella: string
          p_ip: string
          p_llave: Json
          p_navegador: string
          p_session_id: string
          p_sistema: string
          p_tipo: string
        }
        Returns: Json
      }
      whatsapp_status_rank: { Args: { status: string }; Returns: number }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const

