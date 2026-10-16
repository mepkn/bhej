import { Authenticated, AuthLoading, Unauthenticated } from "convex/react";
import { Spinner } from "@/components/ui/spinner";
import { FeedPage } from "@/pages/FeedPage";
import { SignInPage } from "@/pages/SignInPage";

export default function App() {
  return (
    <>
      <AuthLoading>
        <div className="flex min-h-dvh items-center justify-center">
          <Spinner className="size-6 text-muted-foreground" />
        </div>
      </AuthLoading>
      <Unauthenticated>
        <SignInPage />
      </Unauthenticated>
      <Authenticated>
        <FeedPage />
      </Authenticated>
    </>
  );
}
