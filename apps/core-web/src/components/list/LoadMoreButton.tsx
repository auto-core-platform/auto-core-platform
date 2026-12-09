import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

/** "Weitere laden" under a list that pages by cursor (the list itself is not a data table). */
export function LoadMoreButton({
  isLoading,
  onLoadMore,
}: {
  isLoading: boolean;
  onLoadMore: () => void;
}) {
  const { t } = useTranslation("common");
  return (
    <Button
      type="button"
      variant="outline"
      className="min-h-11"
      disabled={isLoading}
      aria-busy={isLoading}
      onClick={onLoadMore}
    >
      {t("dataTable.infinite.loadMore")}
    </Button>
  );
}
