import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { AxiosError, type AxiosResponse } from "axios";
import { adminAulas } from "@/lib/api/admin";
import { getAula, type Aula, type AulaDetalhe } from "@/lib/api/conteudo";
import { AulaModal } from "./AulaModal";

vi.mock("@/lib/api/conteudo", () => ({ getAula: vi.fn(), getTrilha: vi.fn() }));
vi.mock("@/lib/api/admin", () => ({
  adminAulas: { create: vi.fn(), update: vi.fn(), uploadDocument: vi.fn() },
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const LINK_ATUAL = "https://drive.google.com/file/d/abc123/view";
const AULA: Aula = {
  id: "a1",
  title: "Aula 1",
  duration_minutes: 30,
  order: 2,
  completed: false,
  is_doc: false,
};
const DETALHE: AulaDetalhe = {
  id: "a1",
  module_id: "m1",
  title: "Aula 1",
  description: "Descrição atual",
  drive_file_id: "abc123",
  document_url: null,
  is_doc: false,
  duration_minutes: 30,
  completed: false,
  track: { id: "t1", title: "Trilha 1" },
  next_lesson: null,
};

function renderModal(editingAula: Aula | null = AULA) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
  });
  render(
    <QueryClientProvider client={client}>
      <AulaModal
        open
        onOpenChange={vi.fn()}
        moduleId="m1"
        trackId="t1"
        editingAula={editingAula}
        trilhas={[]}
        onSuccess={vi.fn()}
      />
    </QueryClientProvider>,
  );
  return client;
}

const campoLink = () => screen.getByPlaceholderText("https://drive.google.com/file/d/...");
const botaoSalvar = () => screen.getByRole("button", { name: "Salvar" });

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getAula).mockResolvedValue(DETALHE);
});

it("preenche descrição e link do Drive ao editar uma aula em vídeo", async () => {
  renderModal();

  await waitFor(() => expect(campoLink()).toHaveValue(LINK_ATUAL));
  expect(screen.getByDisplayValue("Descrição atual")).toBeInTheDocument();
});

it("bloqueia salvar enquanto os dados da aula carregam", async () => {
  vi.mocked(getAula).mockReturnValue(new Promise(() => {}));
  renderModal();

  expect(await screen.findByRole("status")).toHaveTextContent("Carregando dados da aula...");
  expect(botaoSalvar()).toBeDisabled();
});

it("mostra o documento atual ao editar uma aula em documento", async () => {
  vi.mocked(getAula).mockResolvedValue({
    ...DETALHE,
    is_doc: true,
    drive_file_id: "https://x.test/doc.pdf",
  });
  renderModal({ ...AULA, is_doc: true });

  const link = await screen.findByRole("link", { name: "Ver documento atual" });
  expect(link).toHaveAttribute("href", "https://x.test/doc.pdf");
});

it("avisa e bloqueia salvar quando a busca da aula falha", async () => {
  vi.mocked(getAula).mockRejectedValue(new Error("falha"));
  renderModal();

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Não foi possível carregar os dados da aula. Feche e tente novamente.",
  );
  expect(botaoSalvar()).toBeDisabled();
});

it("não envia o link do Drive quando ele não mudou", async () => {
  const user = userEvent.setup();
  vi.mocked(adminAulas.update).mockResolvedValue(undefined as never);
  renderModal();

  await waitFor(() => expect(campoLink()).toHaveValue(LINK_ATUAL));
  await user.click(botaoSalvar());

  await waitFor(() => expect(adminAulas.update).toHaveBeenCalledTimes(1));
  const [, payload] = vi.mocked(adminAulas.update).mock.calls[0];
  expect(payload).not.toHaveProperty("drive_url");
});

it("recusa trocar de vídeo para documento sem escolher arquivo", async () => {
  const user = userEvent.setup();
  renderModal();

  await waitFor(() => expect(campoLink()).toHaveValue(LINK_ATUAL));
  await user.click(screen.getByRole("tab", { name: "Doc" }));
  await user.click(botaoSalvar());

  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Selecione um documento."));
  expect(adminAulas.update).not.toHaveBeenCalled();
});

it("invalida o cache da página da aula depois de salvar", async () => {
  const user = userEvent.setup();
  vi.mocked(adminAulas.update).mockResolvedValue(undefined as never);
  const client = renderModal();

  await waitFor(() => expect(campoLink()).toHaveValue(LINK_ATUAL));
  client.setQueryData(["aula", "a1"], DETALHE);
  await user.click(botaoSalvar());

  await waitFor(() => expect(adminAulas.update).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(client.getQueryState(["aula", "a1"])?.isInvalidated).toBe(true));
});

it("envia a duração digitada", async () => {
  const user = userEvent.setup();
  vi.mocked(adminAulas.update).mockResolvedValue(undefined as never);
  renderModal();

  await waitFor(() => expect(campoLink()).toHaveValue(LINK_ATUAL));
  const duracao = screen.getByRole("spinbutton");
  await user.clear(duracao);
  await user.type(duracao, "45");
  await user.click(botaoSalvar());

  await waitFor(() => expect(adminAulas.update).toHaveBeenCalledTimes(1));
  const [, payload] = vi.mocked(adminAulas.update).mock.calls[0];
  expect(payload).toMatchObject({ duration_minutes: 45 });
});

it("mostra a mensagem do backend quando salvar é recusado", async () => {
  const user = userEvent.setup();
  vi.mocked(adminAulas.update).mockRejectedValue(
    new AxiosError("Request failed", "ERR_BAD_REQUEST", undefined, undefined, {
      status: 400,
      data: { error: { code: "DRIVE_FILE_NOT_ACCESSIBLE", message: "O arquivo é privado." } },
    } as AxiosResponse),
  );
  renderModal();

  await waitFor(() => expect(campoLink()).toHaveValue(LINK_ATUAL));
  await user.click(botaoSalvar());

  await waitFor(() => expect(toast.error).toHaveBeenCalledWith("O arquivo é privado."));
});

it("envia null quando descrição e duração ficam em branco", async () => {
  const user = userEvent.setup();
  vi.mocked(adminAulas.update).mockResolvedValue(undefined as never);
  renderModal();

  await waitFor(() => expect(campoLink()).toHaveValue(LINK_ATUAL));
  await user.clear(screen.getByDisplayValue("Descrição atual"));
  await user.clear(screen.getByRole("spinbutton"));
  await user.click(botaoSalvar());

  await waitFor(() => expect(adminAulas.update).toHaveBeenCalledTimes(1));
  const [, payload] = vi.mocked(adminAulas.update).mock.calls[0];
  expect(payload).toMatchObject({ description: null, duration_minutes: null });
});
