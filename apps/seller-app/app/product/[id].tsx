import { useLocalSearchParams, useRouter } from "expo-router";
import { ProductEditor } from "../../src/components/product-editor";

export default function EditProduct() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  return <ProductEditor id={id} onDeleted={() => router.back()} />;
}
