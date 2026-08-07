declare module "react" {
  export type ReactNode = unknown;
  export type ReactElement = unknown;
  export interface ProviderProps<T> {
    value: T;
    children?: ReactNode;
  }
  export type Provider<T> = (props: ProviderProps<T>) => ReactElement;
  export interface Context<T> {
    Provider: Provider<T>;
  }
  export function createContext<T>(defaultValue: T): Context<T>;
  export function useContext<T>(context: Context<T>): T;
}
