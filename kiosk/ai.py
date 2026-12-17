"""AI provider: transcription, text parsing and vision, all configured from env.

Every function raises NotConfigured when OPENAI_API_KEY is empty.
"""

import os
from typing import Literal

from pydantic import BaseModel, Field

TasteTag = Literal["Sour", "Bitter", "Thin", "Balanced", "Sweet", "Syrupy"]


class NotConfigured(Exception):
    pass


class BrewParse(BaseModel):
    grind: float | None = Field(None, description="Grind setting used, as the user says it")
    yield_g: float | None = Field(None, description="Espresso output or filter water in grams")
    time_s: int | None = Field(None, description="Shot or brew time in seconds")
    dose: float | None = Field(None, description="Dose in grams")
    tags: list[TasteTag] = Field(default_factory=list, description="Taste tags the user mentions")
    next_grind: float | None = Field(None, description="Grind setting to use next time, if the user says one")
    dialled: bool | None = Field(None, description="True if the user says it is dialled in or perfect")


class StepParse(BaseModel):
    at: int = Field(description="Seconds from the start")
    total: float | None = Field(None, description="Scale total in grams at this step")
    valve: Literal["close", "open"] | None = None
    label: str = ""


class RecipeParse(BaseModel):
    steps: list[StepParse] = Field(default_factory=list)
    dose: float | None = None
    yield_g: float | None = None
    grind: float | None = None
    temp_c: float | None = None


class BagReading(BaseModel):
    name: str | None = Field(None, description="Coffee name, usually farm, lot or blend name")
    roaster: str | None = None
    origin: str | None = Field(None, description="Country and region")
    process: str | None = Field(None, description="Washed, natural, honey, anaerobic...")
    roast_level: Literal["light", "medium", "medium-dark", "dark"] | None = None
    roast_date: str | None = Field(None, description="Roast date as YYYY-MM-DD if printed")
    notes: list[str] = Field(default_factory=list, description="Flavour notes, short lower-case words")
    box: list[float] | None = Field(
        None, description="Bag bounding box as fractions of the image: [x0, y0, x1, y1]"
    )


class CodeReading(BaseModel):
    code: str | None = Field(None, description="Handwritten code like B07 or S01, or null if unreadable")


class JarParse(BaseModel):
    bean_code: str | None = None
    bean_name: str | None = None
    grams: float | None = None


def _key() -> str:
    return os.environ.get("OPENAI_API_KEY", "").strip()


def _timeout() -> float:
    return float(os.environ.get("KIOSK_AI_TIMEOUT") or 45)


def _llm_model() -> str:
    return os.environ.get("KIOSK_LLM_MODEL") or "gpt-4.1-mini"


def _stt_model() -> str:
    return os.environ.get("KIOSK_STT_MODEL") or "gpt-4o-mini-transcribe"


def is_configured() -> bool:
    return bool(_key())


def status() -> dict:
    configured = is_configured()
    return {"configured": configured, "stt": configured, "llm": configured}


def _client():
    from openai import AsyncOpenAI

    if not is_configured():
        raise NotConfigured
    return AsyncOpenAI(
        api_key=_key(), base_url=os.environ.get("OPENAI_BASE_URL") or None, timeout=_timeout(), max_retries=1
    )


async def _run(output_type, instructions: str, prompt):
    from pydantic_ai import Agent
    from pydantic_ai.models.openai import OpenAIChatModel
    from pydantic_ai.providers.openai import OpenAIProvider

    model = OpenAIChatModel(_llm_model(), provider=OpenAIProvider(openai_client=_client()))
    agent = Agent(model, output_type=output_type, instructions=instructions)
    result = await agent.run(prompt)
    return result.output


async def transcribe(audio: bytes, filename: str, content_type: str) -> str:
    client = _client()
    result = await client.audio.transcriptions.create(
        model=_stt_model(), file=(filename, audio, content_type), language="en"
    )
    return result.text.strip()


async def parse_brew(text: str, method: str, current: dict | None) -> BrewParse:
    kind = "an espresso shot" if method == "esp" else "a Hario Switch filter brew"
    instructions = (
        f"Extract the details of {kind} from a spoken note. Numbers the user does not say stay null. "
        "Times like 'one forty five' are 105 seconds. Grind numbers are DF54 dial settings. "
        "Only use these taste tags: Sour, Bitter, Thin, Balanced, Sweet, Syrupy."
    )
    prompt = f"Current recipe: {current or {}}\nNote: {text}"
    return await _run(BrewParse, instructions, prompt)


async def parse_recipe(text: str) -> RecipeParse:
    instructions = (
        "Turn a dictated coffee recipe into structured steps. 'at' is seconds from the start; "
        "'total' is the scale reading in grams after the pour; valve is close or open for a Hario Switch."
    )
    return await _run(RecipeParse, instructions, text)


async def read_bag(image_jpeg: bytes) -> BagReading:
    from pydantic_ai import BinaryContent

    instructions = (
        "Read a coffee bag photo. Fill only what is printed on the bag. "
        "Also give the bag's bounding box as fractions of the image."
    )
    prompt = ["Read this bag.", BinaryContent(data=image_jpeg, media_type="image/jpeg")]
    return await _run(BagReading, instructions, prompt)


async def read_code(image_jpeg: bytes) -> str | None:
    from pydantic_ai import BinaryContent

    instructions = "Read the short handwritten code on a coffee bag: a letter B or S followed by digits."
    prompt = ["Read the code.", BinaryContent(data=image_jpeg, media_type="image/jpeg")]
    result: CodeReading = await _run(CodeReading, instructions, prompt)
    return result.code


async def parse_jar(text: str, beans: list[dict]) -> JarParse:
    listing = "\n".join(f"{b['code']}: {b['name']}" for b in beans)
    instructions = (
        "The user says which coffee they are pouring into the odds-and-ends jar and how many grams. "
        "Match it to one of the listed beans by code or name."
    )
    return await _run(JarParse, instructions, f"Beans:\n{listing}\n\nSaid: {text}")
