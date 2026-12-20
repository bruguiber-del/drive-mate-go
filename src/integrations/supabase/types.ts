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
    PostgrestVersion: "14.1"
  }
  public: {
    Tables: {
      app_ratings: {
        Row: {
          created_at: string
          id: string
          review: string | null
          stars: number
          trip_id: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          review?: string | null
          stars: number
          trip_id?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          review?: string | null
          stars?: number
          trip_id?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "app_ratings_trip_id_fkey"
            columns: ["trip_id"]
            isOneToOne: false
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
        ]
      }
      driver_locations: {
        Row: {
          accuracy: number | null
          created_at: string
          driver_id: string
          heading: number | null
          id: string
          latitude: number
          longitude: number
          speed: number | null
          trip_id: string
        }
        ComputedFields: never
        Insert: {
          accuracy?: number | null
          created_at?: string
          driver_id: string
          heading?: number | null
          id?: string
          latitude: number
          longitude: number
          speed?: number | null
          trip_id: string
        }
        Update: {
          accuracy?: number | null
          created_at?: string
          driver_id?: string
          heading?: number | null
          id?: string
          latitude?: number
          longitude?: number
          speed?: number | null
          trip_id?: string
        }
        Relationships: []
      }
      group_trip_members: {
        Row: {
          driver_id: string
          group_id: string
          id: string
          joined_at: string
          trip_id: string
        }
        ComputedFields: never
        Insert: {
          driver_id: string
          group_id: string
          id?: string
          joined_at?: string
          trip_id: string
        }
        Update: {
          driver_id?: string
          group_id?: string
          id?: string
          joined_at?: string
          trip_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_trip_members_driver_id_fkey"
            columns: ["driver_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_trip_members_group_id_fkey"
            columns: ["group_id"]
            isOneToOne: false
            referencedRelation: "group_trips"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "group_trip_members_trip_id_fkey"
            columns: ["trip_id"]
            isOneToOne: true
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
        ]
      }
      group_trips: {
        Row: {
          code: string
          created_at: string
          creator_driver_id: string
          id: string
          status: string
        }
        ComputedFields: never
        Insert: {
          code: string
          created_at?: string
          creator_driver_id: string
          id?: string
          status?: string
        }
        Update: {
          code?: string
          created_at?: string
          creator_driver_id?: string
          id?: string
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "group_trips_creator_driver_id_fkey"
            columns: ["creator_driver_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      official_radars: {
        Row: {
          id: string
          lat: number
          lng: number
          maxspeed_kmh: number | null
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          id: string
          lat: number
          lng: number
          maxspeed_kmh?: number | null
          updated_at?: string
        }
        Update: {
          id?: string
          lat?: number
          lng?: number
          maxspeed_kmh?: number | null
          updated_at?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          accepts_detour_passengers: boolean
          avatar_url: string | null
          average_rating: number
          city: string | null
          country: string | null
          created_at: string
          full_name: string | null
          id: string
          is_admin: boolean
          max_detour_km: number
          phone: string | null
          stripe_connect_account_id: string | null
          stripe_connect_onboarded: boolean
          stripe_customer_id: string | null
          suspended_at: string | null
          suspension_reason: string | null
          terms_accepted_at: string | null
        }
        ComputedFields: never
        Insert: {
          accepts_detour_passengers?: boolean
          avatar_url?: string | null
          average_rating?: number
          city?: string | null
          country?: string | null
          created_at?: string
          full_name?: string | null
          id: string
          is_admin?: boolean
          max_detour_km?: number
          phone?: string | null
          stripe_connect_account_id?: string | null
          stripe_connect_onboarded?: boolean
          stripe_customer_id?: string | null
          suspended_at?: string | null
          suspension_reason?: string | null
          terms_accepted_at?: string | null
        }
        Update: {
          accepts_detour_passengers?: boolean
          avatar_url?: string | null
          average_rating?: number
          city?: string | null
          country?: string | null
          created_at?: string
          full_name?: string | null
          id?: string
          is_admin?: boolean
          max_detour_km?: number
          phone?: string | null
          stripe_connect_account_id?: string | null
          stripe_connect_onboarded?: boolean
          stripe_customer_id?: string | null
          suspended_at?: string | null
          suspension_reason?: string | null
          terms_accepted_at?: string | null
        }
        Relationships: []
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          id: string
          p256dh: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          id?: string
          p256dh: string
          user_id: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          id?: string
          p256dh?: string
          user_id?: string
        }
        Relationships: []
      }
      ratings: {
        Row: {
          created_at: string
          id: string
          rated_user_id: string
          rater_id: string
          review: string | null
          stars: number
          trip_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          rated_user_id: string
          rater_id: string
          review?: string | null
          stars: number
          trip_id: string
        }
        Update: {
          created_at?: string
          id?: string
          rated_user_id?: string
          rater_id?: string
          review?: string | null
          stars?: number
          trip_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ratings_trip_id_fkey"
            columns: ["trip_id"]
            isOneToOne: false
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
        ]
      }
      recurring_trips: {
        Row: {
          accepts_passengers: boolean
          active: boolean
          created_at: string
          days_of_week: number[]
          departure_time: string
          destination_lat: number
          destination_lng: number
          destination_name: string
          id: string
          last_reminded_date: string | null
          origin_lat: number | null
          origin_lng: number | null
          origin_name: string | null
          stops: NonNullable<Json>
          user_id: string
        }
        ComputedFields: never
        Insert: {
          accepts_passengers?: boolean
          active?: boolean
          created_at?: string
          days_of_week: number[]
          departure_time: string
          destination_lat: number
          destination_lng: number
          destination_name: string
          id?: string
          last_reminded_date?: string | null
          origin_lat?: number | null
          origin_lng?: number | null
          origin_name?: string | null
          stops?: NonNullable<Json>
          user_id: string
        }
        Update: {
          accepts_passengers?: boolean
          active?: boolean
          created_at?: string
          days_of_week?: number[]
          departure_time?: string
          destination_lat?: number
          destination_lng?: number
          destination_name?: string
          id?: string
          last_reminded_date?: string | null
          origin_lat?: number | null
          origin_lng?: number | null
          origin_name?: string | null
          stops?: NonNullable<Json>
          user_id?: string
        }
        Relationships: []
      }
      reports: {
        Row: {
          created_at: string
          description: string
          id: string
          kind: string
          reported_user_id: string | null
          reporter_id: string
          reviewed_at: string | null
          status: string
          trip_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          description: string
          id?: string
          kind: string
          reported_user_id?: string | null
          reporter_id: string
          reviewed_at?: string | null
          status?: string
          trip_id?: string | null
        }
        Update: {
          created_at?: string
          description?: string
          id?: string
          kind?: string
          reported_user_id?: string | null
          reporter_id?: string
          reviewed_at?: string | null
          status?: string
          trip_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "reports_trip_id_fkey"
            columns: ["trip_id"]
            isOneToOne: false
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
        ]
      }
      road_alerts: {
        Row: {
          confirmations: number
          created_at: string
          creator_id: string
          expires_at: string
          id: string
          kind: string
          lat: number
          length_km: number | null
          lng: number
        }
        ComputedFields: never
        Insert: {
          confirmations?: number
          created_at?: string
          creator_id: string
          expires_at: string
          id?: string
          kind: string
          lat: number
          length_km?: number | null
          lng: number
        }
        Update: {
          confirmations?: number
          created_at?: string
          creator_id?: string
          expires_at?: string
          id?: string
          kind?: string
          lat?: number
          length_km?: number | null
          lng?: number
        }
        Relationships: []
      }
      saved_places: {
        Row: {
          created_at: string
          icon: string | null
          id: string
          kind: string
          label: string
          lat: number
          lng: number
          name: string
          position: number
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          icon?: string | null
          id?: string
          kind?: string
          label: string
          lat: number
          lng: number
          name: string
          position?: number
          user_id: string
        }
        Update: {
          created_at?: string
          icon?: string | null
          id?: string
          kind?: string
          label?: string
          lat?: number
          lng?: number
          name?: string
          position?: number
          user_id?: string
        }
        Relationships: []
      }
      spotify_connections: {
        Row: {
          avatar_url: string | null
          connected_at: string
          display_name: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          connected_at?: string
          display_name?: string | null
          user_id: string
        }
        Update: {
          avatar_url?: string | null
          connected_at?: string
          display_name?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "spotify_connections_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      support_messages: {
        Row: {
          context: string | null
          created_at: string
          id: string
          message: string
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          context?: string | null
          created_at?: string
          id?: string
          message: string
          user_id?: string | null
        }
        Update: {
          context?: string | null
          created_at?: string
          id?: string
          message?: string
          user_id?: string | null
        }
        Relationships: []
      }
      trip_passengers: {
        Row: {
          created_at: string
          deposit_amount_cents: number | null
          deposit_payment_intent_id: string | null
          destination_lat: number | null
          destination_lng: number | null
          destination_name: string | null
          detour_km: number
          dropped_off_at: string | null
          id: string
          is_friend: boolean
          matched_dropoff_name: string | null
          matched_pickup_name: string | null
          origin_lat: number | null
          origin_lng: number | null
          origin_name: string | null
          passenger_id: string | null
          passenger_name: string | null
          picked_up_at: string | null
          price: number | null
          receipt: Json | null
          route_distance_km: number | null
          status: string
          stripe_payment_intent_id: string | null
          trip_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          deposit_amount_cents?: number | null
          deposit_payment_intent_id?: string | null
          destination_lat?: number | null
          destination_lng?: number | null
          destination_name?: string | null
          detour_km?: number
          dropped_off_at?: string | null
          id?: string
          is_friend?: boolean
          matched_dropoff_name?: string | null
          matched_pickup_name?: string | null
          origin_lat?: number | null
          origin_lng?: number | null
          origin_name?: string | null
          passenger_id?: string | null
          passenger_name?: string | null
          picked_up_at?: string | null
          price?: number | null
          receipt?: Json | null
          route_distance_km?: number | null
          status?: string
          stripe_payment_intent_id?: string | null
          trip_id: string
        }
        Update: {
          created_at?: string
          deposit_amount_cents?: number | null
          deposit_payment_intent_id?: string | null
          destination_lat?: number | null
          destination_lng?: number | null
          destination_name?: string | null
          detour_km?: number
          dropped_off_at?: string | null
          id?: string
          is_friend?: boolean
          matched_dropoff_name?: string | null
          matched_pickup_name?: string | null
          origin_lat?: number | null
          origin_lng?: number | null
          origin_name?: string | null
          passenger_id?: string | null
          passenger_name?: string | null
          picked_up_at?: string | null
          price?: number | null
          receipt?: Json | null
          route_distance_km?: number | null
          status?: string
          stripe_payment_intent_id?: string | null
          trip_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "trip_passengers_trip_id_fkey"
            columns: ["trip_id"]
            isOneToOne: false
            referencedRelation: "trips"
            referencedColumns: ["id"]
          },
        ]
      }
      trips: {
        Row: {
          accepts_passengers: boolean
          completed_at: string | null
          created_at: string
          destination_lat: number | null
          destination_lng: number | null
          destination_name: string | null
          driver_id: string
          driver_lat: number | null
          driver_lng: number | null
          free_seats: number | null
          id: string
          invite_code: string | null
          location_updated_at: string | null
          next_stop_lat: number | null
          next_stop_lng: number | null
          next_stop_name: string | null
          origin_lat: number | null
          origin_lng: number | null
          origin_name: string | null
          passenger_id: string | null
          price: number | null
          rating: number | null
          recurring_trip_id: string | null
          reminder_sent_at: string | null
          scheduled_at: string | null
          spotify_jam_link: string | null
          status: string
          stops: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          accepts_passengers?: boolean
          completed_at?: string | null
          created_at?: string
          destination_lat?: number | null
          destination_lng?: number | null
          destination_name?: string | null
          driver_id: string
          driver_lat?: number | null
          driver_lng?: number | null
          free_seats?: number | null
          id?: string
          invite_code?: string | null
          location_updated_at?: string | null
          next_stop_lat?: number | null
          next_stop_lng?: number | null
          next_stop_name?: string | null
          origin_lat?: number | null
          origin_lng?: number | null
          origin_name?: string | null
          passenger_id?: string | null
          price?: number | null
          rating?: number | null
          recurring_trip_id?: string | null
          reminder_sent_at?: string | null
          scheduled_at?: string | null
          spotify_jam_link?: string | null
          status?: string
          stops?: NonNullable<Json>
        }
        Update: {
          accepts_passengers?: boolean
          completed_at?: string | null
          created_at?: string
          destination_lat?: number | null
          destination_lng?: number | null
          destination_name?: string | null
          driver_id?: string
          driver_lat?: number | null
          driver_lng?: number | null
          free_seats?: number | null
          id?: string
          invite_code?: string | null
          location_updated_at?: string | null
          next_stop_lat?: number | null
          next_stop_lng?: number | null
          next_stop_name?: string | null
          origin_lat?: number | null
          origin_lng?: number | null
          origin_name?: string | null
          passenger_id?: string | null
          price?: number | null
          rating?: number | null
          recurring_trip_id?: string | null
          reminder_sent_at?: string | null
          scheduled_at?: string | null
          spotify_jam_link?: string | null
          status?: string
          stops?: NonNullable<Json>
        }
        Relationships: [
          {
            foreignKeyName: "trips_recurring_trip_id_fkey"
            columns: ["recurring_trip_id"]
            isOneToOne: false
            referencedRelation: "recurring_trips"
            referencedColumns: ["id"]
          },
        ]
      }
      vehicles: {
        Row: {
          brand: string
          category: string
          cost_per_km: number
          created_at: string
          estimated_consumption: number
          fuel_type: string
          id: string
          is_active: boolean
          license_plate: string
          model: string
          user_id: string
          verification_status: string
          year: number
        }
        ComputedFields: never
        Insert: {
          brand: string
          category: string
          cost_per_km?: number
          created_at?: string
          estimated_consumption?: number
          fuel_type: string
          id?: string
          is_active?: boolean
          license_plate: string
          model: string
          user_id: string
          verification_status?: string
          year: number
        }
        Update: {
          brand?: string
          category?: string
          cost_per_km?: number
          created_at?: string
          estimated_consumption?: number
          fuel_type?: string
          id?: string
          is_active?: boolean
          license_plate?: string
          model?: string
          user_id?: string
          verification_status?: string
          year?: number
        }
        Relationships: []
      }
      verification_requests: {
        Row: {
          created_at: string
          id: string
          kind: string
          reason: string | null
          reviewed_at: string | null
          status: string
          storage_path: string
          user_id: string
          vehicle_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          kind: string
          reason?: string | null
          reviewed_at?: string | null
          status?: string
          storage_path: string
          user_id: string
          vehicle_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          kind?: string
          reason?: string | null
          reviewed_at?: string | null
          status?: string
          storage_path?: string
          user_id?: string
          vehicle_id?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      confirm_road_alert: {
        Args: {
          p_alert_id: string
          p_extend_seconds: number
          p_still_there: boolean
        }
        Returns: undefined
      }
      get_driver_position_history: {
        Args: { p_limit?: number; p_trip_id: string }
        Returns: {
          created_at: string
          latitude: number
          longitude: number
        }[]
      }
      get_latest_driver_location: {
        Args: { p_trip_id: string }
        Returns: {
          created_at: string
          heading: number
          latitude: number
          longitude: number
          speed: number
        }[]
      }
      has_nearby_road_alert: {
        Args: {
          p_lat: number
          p_lng: number
          p_radius_m: number
          p_user: string
        }
        Returns: boolean
      }
      have_shared_trip: {
        Args: { p_other: string; p_user: string }
        Returns: boolean
      }
      is_group_trip_member: {
        Args: { p_group_id: string; p_user: string }
        Returns: boolean
      }
      passenger_has_active_request: {
        Args: { p_passenger: string }
        Returns: boolean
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
