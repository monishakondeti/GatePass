export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      bookings: {
        Row: {
          booked_slot: string
          created_at: string | null
          id: string
          status: string
          truck_id: string
        }
        ComputedFields: never
        Insert: {
          booked_slot: string
          created_at?: string | null
          id?: string
          status?: string
          truck_id: string
        }
        Update: {
          booked_slot?: string
          created_at?: string | null
          id?: string
          status?: string
          truck_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "bookings_truck_id_fkey"
            columns: ["truck_id"]
            isOneToOne: false
            referencedRelation: "trucks"
            referencedColumns: ["id"]
          },
        ]
      }
      gate_entries: {
        Row: {
          booking_id: string
          entered_by: string | null
          entry_time: string
          exit_exception_at: string | null
          exit_exception_by: string | null
          exit_exception_reason: string | null
          exit_time: string | null
          exited_by: string | null
          gate_pass_id: string
          id: string
          status: string
          truck_id: string
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          entered_by?: string | null
          entry_time?: string
          exit_exception_at?: string | null
          exit_exception_by?: string | null
          exit_exception_reason?: string | null
          exit_time?: string | null
          exited_by?: string | null
          gate_pass_id: string
          id?: string
          status?: string
          truck_id: string
        }
        Update: {
          booking_id?: string
          entered_by?: string | null
          entry_time?: string
          exit_exception_at?: string | null
          exit_exception_by?: string | null
          exit_exception_reason?: string | null
          exit_time?: string | null
          exited_by?: string | null
          gate_pass_id?: string
          id?: string
          status?: string
          truck_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "gate_entries_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gate_entries_entered_by_fkey"
            columns: ["entered_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gate_entries_exit_exception_by_fkey"
            columns: ["exit_exception_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gate_entries_exited_by_fkey"
            columns: ["exited_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gate_entries_gate_pass_id_fkey"
            columns: ["gate_pass_id"]
            isOneToOne: true
            referencedRelation: "gate_passes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gate_entries_truck_id_fkey"
            columns: ["truck_id"]
            isOneToOne: false
            referencedRelation: "trucks"
            referencedColumns: ["id"]
          },
        ]
      }
      gate_passes: {
        Row: {
          booking_id: string
          expires_at: string
          id: string
          issued_at: string
          status: string
          token_hash: string
          used_at: string | null
        }
        ComputedFields: never
        Insert: {
          booking_id: string
          expires_at: string
          id?: string
          issued_at?: string
          status?: string
          token_hash: string
          used_at?: string | null
        }
        Update: {
          booking_id?: string
          expires_at?: string
          id?: string
          issued_at?: string
          status?: string
          token_hash?: string
          used_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "gate_passes_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: true
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
        ]
      }
      loading_bays: {
        Row: {
          bay_name: string
          id: string
          status: string
          supported_truck_type: string | null
        }
        ComputedFields: never
        Insert: {
          bay_name: string
          id?: string
          status?: string
          supported_truck_type?: string | null
        }
        Update: {
          bay_name?: string
          id?: string
          status?: string
          supported_truck_type?: string | null
        }
        Relationships: []
      }
      operational_events: {
        Row: {
          action: string
          actor_id: string | null
          actor_role: string | null
          assignment_id: string | null
          booking_id: string | null
          details: NonNullable<Json>
          gate_entry_id: string | null
          gate_pass_id: string | null
          id: number
          loading_bay_id: string | null
          occurred_at: string
          result: string | null
          truck_id: string | null
        }
        ComputedFields: never
        Insert: {
          action: string
          actor_id?: string | null
          actor_role?: string | null
          assignment_id?: string | null
          booking_id?: string | null
          details?: NonNullable<Json>
          gate_entry_id?: string | null
          gate_pass_id?: string | null
          id?: never
          loading_bay_id?: string | null
          occurred_at?: string
          result?: string | null
          truck_id?: string | null
        }
        Update: {
          action?: string
          actor_id?: string | null
          actor_role?: string | null
          assignment_id?: string | null
          booking_id?: string | null
          details?: NonNullable<Json>
          gate_entry_id?: string | null
          gate_pass_id?: string | null
          id?: never
          loading_bay_id?: string | null
          occurred_at?: string
          result?: string | null
          truck_id?: string | null
        }
        Relationships: []
      }
      profiles: {
        Row: {
          approved_at: string | null
          approved_by: string | null
          created_at: string | null
          full_name: string | null
          id: string
          role: string
        }
        ComputedFields: never
        Insert: {
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string | null
          full_name?: string | null
          id: string
          role?: string
        }
        Update: {
          approved_at?: string | null
          approved_by?: string | null
          created_at?: string | null
          full_name?: string | null
          id?: string
          role?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_approved_by_fkey"
            columns: ["approved_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      truck_assignments: {
        Row: {
          assigned_at: string
          cancel_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          gate_entry_id: string | null
          id: string
          loading_bay_id: string
          loading_completed_at: string | null
          loading_started_at: string | null
          status: string
          truck_id: string
        }
        ComputedFields: never
        Insert: {
          assigned_at?: string
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          gate_entry_id?: string | null
          id?: string
          loading_bay_id: string
          loading_completed_at?: string | null
          loading_started_at?: string | null
          status?: string
          truck_id: string
        }
        Update: {
          assigned_at?: string
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          gate_entry_id?: string | null
          id?: string
          loading_bay_id?: string
          loading_completed_at?: string | null
          loading_started_at?: string | null
          status?: string
          truck_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "truck_assignments_cancelled_by_fkey"
            columns: ["cancelled_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "truck_assignments_gate_entry_id_fkey"
            columns: ["gate_entry_id"]
            isOneToOne: false
            referencedRelation: "gate_entries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "truck_assignments_gate_entry_id_fkey"
            columns: ["gate_entry_id"]
            isOneToOne: false
            referencedRelation: "v_inside_trucks"
            referencedColumns: ["gate_entry_id"]
          },
          {
            foreignKeyName: "truck_assignments_gate_entry_id_fkey"
            columns: ["gate_entry_id"]
            isOneToOne: false
            referencedRelation: "v_waiting_queue"
            referencedColumns: ["gate_entry_id"]
          },
          {
            foreignKeyName: "truck_assignments_loading_bay_id_fkey"
            columns: ["loading_bay_id"]
            isOneToOne: false
            referencedRelation: "loading_bays"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "truck_assignments_truck_id_fkey"
            columns: ["truck_id"]
            isOneToOne: false
            referencedRelation: "trucks"
            referencedColumns: ["id"]
          },
        ]
      }
      trucks: {
        Row: {
          created_at: string | null
          driver_name: string
          driver_phone: string
          id: string
          registration_number: string
          transport_company_id: string
          truck_type: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string | null
          driver_name: string
          driver_phone: string
          id?: string
          registration_number: string
          transport_company_id: string
          truck_type: string
        }
        Update: {
          created_at?: string | null
          driver_name?: string
          driver_phone?: string
          id?: string
          registration_number?: string
          transport_company_id?: string
          truck_type?: string
        }
        Relationships: [
          {
            foreignKeyName: "trucks_transport_company_id_fkey"
            columns: ["transport_company_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      v_inside_trucks: {
        Row: {
          assignment_id: string | null
          assignment_status: string | null
          bay_name: string | null
          booking_id: string | null
          can_exit: boolean | null
          driver_name: string | null
          entry_time: string | null
          exit_exception_at: string | null
          exit_exception_reason: string | null
          gate_entry_id: string | null
          loading_completed_at: string | null
          loading_started_at: string | null
          registration_number: string | null
          stage: string | null
          truck_id: string | null
          truck_type: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "gate_entries_booking_id_fkey"
            columns: ["booking_id"]
            isOneToOne: false
            referencedRelation: "bookings"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "gate_entries_truck_id_fkey"
            columns: ["truck_id"]
            isOneToOne: false
            referencedRelation: "trucks"
            referencedColumns: ["id"]
          },
        ]
      }
      v_waiting_queue: {
        Row: {
          entry_time: string | null
          gate_entry_id: string | null
          queue_position: number | null
          registration_number: string | null
          truck_id: string | null
          truck_type: string | null
          waiting_duration: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "gate_entries_truck_id_fkey"
            columns: ["truck_id"]
            isOneToOne: false
            referencedRelation: "trucks"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      _allocate_bays: { Args: Record<PropertyKey, never>; Returns: number }
      _log_event: {
        Args: {
          p_action: string
          p_assignment_id?: string
          p_booking_id?: string
          p_details?: Json
          p_gate_entry_id?: string
          p_gate_pass_id?: string
          p_loading_bay_id?: string
          p_result?: string
          p_truck_id?: string
        }
        Returns: undefined
      }
      allocate_loading_bays: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      approve_company: {
        Args: { p_approve?: boolean; p_company_id: string }
        Returns: {
          out_approved_at: string
          out_company_id: string
        }[]
      }
      authorize_exit_without_loading: {
        Args: { p_gate_entry_id: string; p_reason: string }
        Returns: {
          out_allocated: number
          out_cancelled_assignment_id: string
          out_gate_entry_id: string
        }[]
      }
      cancel_booking: { Args: { p_booking_id: string }; Returns: undefined }
      complete_loading: {
        Args: { p_assignment_id: string }
        Returns: {
          assigned_at: string
          cancel_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          gate_entry_id: string | null
          id: string
          loading_bay_id: string
          loading_completed_at: string | null
          loading_started_at: string | null
          status: string
          truck_id: string
        }
        SetofOptions: {
          from: "*"
          to: "truck_assignments"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      create_booking_with_pass: {
        Args: { p_slot: string; p_truck_id: string }
        Returns: {
          out_booking_id: string
          out_expires_at: string
          out_gate_pass_id: string
          out_token: string
        }[]
      }
      current_app_role: { Args: Record<PropertyKey, never>; Returns: string }
      dashboard_stats: {
        Args: Record<PropertyKey, never>
        Returns: {
          avg_wait_minutes_today: number
          bays_available: number
          bays_maintenance: number
          bays_occupied: number
          bookings_today: number
          bookings_upcoming: number
          day_start: string
          entries_today: number
          exits_today: number
          no_shows_today: number
          pending_company_approvals: number
          total_trucks: number
          trucks_assigned: number
          trucks_inside: number
          trucks_loading: number
          trucks_ready_to_exit: number
          trucks_waiting: number
        }[]
      }
      expire_stale_passes_and_no_shows: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      is_approved_company: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      record_truck_exit: {
        Args: { p_gate_entry_id: string }
        Returns: {
          out_exit_time: string
          out_message: string
          out_result: string
        }[]
      }
      reissue_gate_pass: {
        Args: { p_booking_id: string }
        Returns: {
          out_expires_at: string
          out_gate_pass_id: string
          out_token: string
        }[]
      }
      scan_gate_pass: {
        Args: { p_token: string }
        Returns: {
          out_entry_time: string
          out_gate_entry_id: string
          out_message: string
          out_registration_number: string
          out_result: string
          out_truck_id: string
          out_truck_type: string
        }[]
      }
      set_bay_maintenance: {
        Args: { p_bay_id: string; p_in_maintenance: boolean; p_reason?: string }
        Returns: {
          out_allocated: number
          out_bay_id: string
          out_status: string
        }[]
      }
      start_loading: {
        Args: { p_assignment_id: string }
        Returns: {
          assigned_at: string
          cancel_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          gate_entry_id: string | null
          id: string
          loading_bay_id: string
          loading_completed_at: string | null
          loading_started_at: string | null
          status: string
          truck_id: string
        }
        SetofOptions: {
          from: "*"
          to: "truck_assignments"
          isOneToOne: true
          isSetofReturn: false
        }
      }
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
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
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const

