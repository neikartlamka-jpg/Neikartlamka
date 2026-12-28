import { Component, type ReactNode } from "react";
import { View } from "react-native";
import { Button, EmptyState, color } from "@toumun/ui-native";
import { tNow } from "../lib/i18n";

interface Props {
  children: ReactNode;
}
interface State {
  error: Error | null;
}

/** Catches render errors anywhere below it so one broken screen never blanks the whole app. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error) {
    if (__DEV__) console.error("Unhandled error", error);
  }

  override render() {
    if (this.state.error) {
      const t = tNow();
      return (
        <View style={{ flex: 1, backgroundColor: color.canvas }}>
          <EmptyState
            title={t("app.error.boundaryTitle")}
            body={t("app.error.boundaryBody")}
            action={<Button title={t("common.retry")} onPress={() => this.setState({ error: null })} />}
          />
        </View>
      );
    }
    return this.props.children;
  }
}
